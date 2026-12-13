from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """
    Every table model in this app inherits from this class.
    SQLAlchemy uses it to track all our table definitions together.
    """
    pass
