from fastapi import Depends, FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

import app.models  # noqa: F401  (registers every table)
from app.core.config import settings
from app.core.database import get_db
from app.modules.activity.router import router as activity_router
from app.modules.auth.router import router as auth_router
from app.modules.barcodes.router import router as barcodes_router
from app.modules.capture.router import router as capture_router
from app.modules.catalog.router import router as catalog_router
from app.modules.households.router import router as households_router
from app.modules.pantry.router import router as pantry_router
from app.modules.planner.router import router as planner_router
from app.modules.recipes.router import router as recipes_router
from app.modules.shopping.router import router as shopping_router

app = FastAPI(
    title="Smart Pantry API",
    version="0.4.0",
    # The interactive docs list every endpoint: handy locally, not something to publish.
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None if settings.is_production else "/redoc",
    openapi_url=None if settings.is_production else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

for router in (
    auth_router,
    households_router,
    catalog_router,
    pantry_router,
    capture_router,
    barcodes_router,
    recipes_router,
    shopping_router,
    activity_router,
    planner_router,
):
    app.include_router(router)


@app.get("/health", tags=["health"])
def health(response: Response, db: Session = Depends(get_db)) -> dict[str, str]:
    """For the container health check and the proxy: up only when the database answers too."""
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unavailable", "database": "unreachable"}
    return {"status": "ok", "database": "ok"}
