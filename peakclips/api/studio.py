"""Combined Peakclips Studio API router composed from domain routers."""

from fastapi import APIRouter

from peakclips.api.ai_config import router as ai_config_router
from peakclips.api.live import router as live_router
from peakclips.api.profiles import router as profiles_router
from peakclips.api.publish import router as publish_router

router = APIRouter()
router.include_router(profiles_router)
router.include_router(ai_config_router)
router.include_router(live_router)
router.include_router(publish_router)
