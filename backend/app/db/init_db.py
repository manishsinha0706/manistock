import asyncio
import logging
from sqlalchemy import text as sa_text
from sqlalchemy.ext.asyncio import create_async_engine
from app.config import get_settings
from app.models import Base

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


async def init_db() -> None:
    settings = get_settings()
    logger.info("Connecting to database...")

    engine = create_async_engine(settings.database_url, echo=True)

    async with engine.begin() as conn:
        logger.info("Creating tables if they do not exist...")
        await conn.run_sync(Base.metadata.create_all)
        logger.info("All tables created successfully.")
        # Idempotent column additions for schema migrations
        await conn.execute(sa_text(
            "ALTER TABLE user_holdings "
            "ADD COLUMN IF NOT EXISTS cost_basis_auto_fetched BOOLEAN DEFAULT false"
        ))

    await engine.dispose()
    logger.info("Database initialisation complete.")


if __name__ == "__main__":
    asyncio.run(init_db())
