import cv2
import numpy as np
import base64
import json
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import asyncio

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── CV Processing Pipeline ──────────────────────────────────────────────────

def detect_defects(frame):
    results = {
        "defects": [],
        "edge_count": 0,
        "contour_count": 0,
        "anomaly_detected": False,
        "roi_active": False,
    }

    h, w = frame.shape[:2]

    # 1. Define ROI (centre 60% of frame — simulates inspection window)
    roi_x1 = int(w * 0.2)
    roi_y1 = int(h * 0.2)
    roi_x2 = int(w * 0.8)
    roi_y2 = int(h * 0.8)
    roi = frame[roi_y1:roi_y2, roi_x1:roi_x2]
    results["roi_active"] = True

    # Draw ROI box
    cv2.rectangle(frame, (roi_x1, roi_y1), (roi_x2, roi_y2), (0, 200, 255), 2)
    cv2.putText(frame, "INSPECTION ROI", (roi_x1 + 6, roi_y1 - 8),
                cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 200, 255), 1)

    # 2. Canny Edge Detection on ROI
    gray_roi = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray_roi, (5, 5), 0)
    edges = cv2.Canny(blurred, threshold1=50, threshold2=150)
    edge_count = int(np.sum(edges > 0))
    results["edge_count"] = edge_count

    # Overlay edges in cyan on the ROI area
    edge_overlay = np.zeros_like(roi)
    edge_overlay[edges > 0] = [255, 255, 0]  # cyan edges
    frame[roi_y1:roi_y2, roi_x1:roi_x2] = cv2.addWeighted(
        roi, 0.75, edge_overlay, 0.5, 0
    )

    # 3. Contour Detection
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    significant = [c for c in contours if cv2.contourArea(c) > 120]
    results["contour_count"] = len(significant)

    for cnt in significant[:12]:  # cap at 12 for perf
        M = cv2.moments(cnt)
        if M["m00"] != 0:
            cx = int(M["m10"] / M["m00"]) + roi_x1
            cy = int(M["m01"] / M["m00"]) + roi_y1
            area = cv2.contourArea(cnt)

            # Classify by contour area
            if area > 2000:
                color = (0, 0, 255)      # red = critical
                label = "CRIT"
                sev = "Critical"
            elif area > 600:
                color = (0, 140, 255)    # orange = major
                label = "MAJ"
                sev = "Major"
            else:
                color = (0, 255, 120)    # green = minor
                label = "MIN"
                sev = "Minor"

            # Shift contour coords to full-frame space
            shifted = cnt + np.array([roi_x1, roi_y1])
            cv2.drawContours(frame, [shifted], -1, color, 2)
            cv2.circle(frame, (cx, cy), 4, color, -1)
            cv2.putText(frame, label, (cx + 6, cy - 4),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.38, color, 1)

            results["defects"].append({
                "x": cx, "y": cy,
                "area": round(area, 1),
                "severity": sev
            })

    # 4. Color Anomaly Detection (HSV-based — flags unusual hues)
    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    # Flag high-saturation unusual blobs (rust, burn marks, etc.)
    lower = np.array([0, 160, 60])
    upper = np.array([15, 255, 255])
    mask_rust = cv2.inRange(hsv, lower, upper)
    lower2 = np.array([160, 160, 60])
    upper2 = np.array([180, 255, 255])
    mask_burn = cv2.inRange(hsv, lower2, upper2)
    anomaly_mask = cv2.bitwise_or(mask_rust, mask_burn)
    anomaly_pixels = int(np.sum(anomaly_mask > 0))

    if anomaly_pixels > 300:
        results["anomaly_detected"] = True
        # Highlight anomaly region
        anomaly_overlay = np.zeros_like(roi)
        anomaly_overlay[anomaly_mask > 0] = [0, 0, 255]
        frame[roi_y1:roi_y2, roi_x1:roi_x2] = cv2.addWeighted(
            frame[roi_y1:roi_y2, roi_x1:roi_x2], 0.8, anomaly_overlay, 0.6, 0
        )
        cv2.putText(frame, "! COLOR ANOMALY", (roi_x1 + 6, roi_y2 + 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 255), 1)

    # 5. HUD overlay
    status_color = (0, 0, 255) if results["defects"] else (0, 255, 120)
    status_text = f"DEFECTS: {len(results['defects'])}  CONTOURS: {results['contour_count']}  EDGES: {results['edge_count']}"
    cv2.rectangle(frame, (0, 0), (w, 28), (10, 12, 18), -1)
    cv2.putText(frame, status_text, (10, 18),
                cv2.FONT_HERSHEY_SIMPLEX, 0.48, status_color, 1)
    cv2.putText(frame, "NEXUS CV PIPELINE v1.0", (w - 210, 18),
                cv2.FONT_HERSHEY_SIMPLEX, 0.42, (80, 80, 120), 1)

    return frame, results


# ── WebSocket-style MJPEG stream ────────────────────────────────────────────

cap = None

def get_cap():
    global cap
    if cap is None or not cap.isOpened():
        cap = cv2.VideoCapture(0)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 800)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    return cap

def generate_frames():
    camera = get_cap()
    while True:
        success, frame = camera.read()
        if not success:
            break
        processed, _ = detect_defects(frame)
        _, buffer = cv2.imencode('.jpg', processed, [cv2.IMWRITE_JPEG_QUALITY, 80])
        yield (b'--frame\r\nContent-Type: image/jpeg\r\n\r\n' +
               buffer.tobytes() + b'\r\n')

@app.get("/video")
def video_feed():
    return StreamingResponse(generate_frames(),
                             media_type="multipart/x-mixed-replace; boundary=frame")


@app.get("/stats")
def get_stats():
    camera = get_cap()
    success, frame = camera.read()
    if not success:
        return {"error": "Camera unavailable"}
    _, results = detect_defects(frame)
    return results


@app.get("/health")
def health():
    return {"status": "ok"}