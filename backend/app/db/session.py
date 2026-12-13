from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from app.config import get_settings

settings = get_settings()

# The engine manages the actual connection pool to Postgres.
# echo=False means it won't print every SQL query to the console.
engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
)

# A session factory: every API request will call this to get
# a fresh, independent database session.
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db():
    """
    Dependency used by FastAPI endpoints.
    Opens a session, hands it to the endpoint, then closes it
    automatically when the request finishes.
    """
    async with AsyncSessionLocal() as session:
        yield session
