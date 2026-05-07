# Backend Setup & Run Plan - NEXUS QC Monitor

## Steps:
- [x] 1. Create Python virtual environment in qc-monitor/Backend/
- [x] 2. Install dependencies from requirements.txt
- [x] 3. Run uvicorn server with reload
- [ ] 4. Verify endpoints: /health, /stats, /video
- [ ] 5. Test full stack with Frontend if needed

Current progress: Backend server running successfully at http://0.0.0.0:8000 (reloader active). Open http://localhost:8000/docs for Swagger UI, /health for check, /video for live MJPEG feed. Next: Frontend setup if needed.
