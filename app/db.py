import os
from urllib.parse import urlsplit

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

url = os.environ.get("DATABASE_URL")
if not url:
    raise RuntimeError("DATABASE_URL is not set. Copy .env.example to .env and fill it in.")
# Hosted providers hand out postgres:// URLs; SQLAlchemy needs the driver named.
url = url.replace("postgres://", "postgresql+psycopg2://", 1).replace("postgresql://", "postgresql+psycopg2://", 1)

host = urlsplit(url).hostname or ""
connect_args = {} if host in ("localhost", "127.0.0.1", "::1") or "sslmode=" in url else {"sslmode": "require"}

# Small pool: on Vercel each function instance keeps its own connections.
engine = create_engine(url, pool_size=2, max_overflow=2, pool_pre_ping=True, pool_recycle=300, connect_args=connect_args)
Session = sessionmaker(engine, expire_on_commit=False)
