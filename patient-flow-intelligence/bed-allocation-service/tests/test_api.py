from fastapi.testclient import TestClient

from bed_allocation.main import app


def test_health():
    response = TestClient(app).get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_manual_admission_preflight():
    for origin in ("http://localhost:5173", "https://localhost:5173"):
        response = TestClient(app).options(
            "/api/v1/manual-admissions",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )

        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
        assert response.headers["access-control-allow-methods"]
