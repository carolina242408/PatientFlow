from collections.abc import AsyncIterator
import os
import ssl

from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bed_allocation.config import settings


def _build_async_engine_args(database_url: str) -> tuple[object, dict[str, object]]:
    url = make_url(database_url)
    connect_args: dict[str, object] = {}

    if url.drivername == "postgresql+asyncpg" and "sslmode" in url.query:
        sslmode = str(url.query["sslmode"]).lower()
        url = url.difference_update_query(["sslmode"])

        if sslmode == "disable":
            connect_args["ssl"] = False
        elif sslmode in {"allow", "prefer", "require", "verify-ca", "verify-full"}:
            ca_cert = "/app/certs/localhostCertificate.pem"
            if os.path.exists(ca_cert):
                ctx = ssl.create_default_context(cafile=ca_cert)
                if sslmode in {"allow", "prefer", "require", "verify-ca"}:
                    ctx.check_hostname = False
            else:
                ctx = ssl.create_default_context()
                if sslmode in {"allow", "prefer", "require"}:
                    ctx.check_hostname = False
                    ctx.verify_mode = ssl.CERT_NONE
                elif sslmode == "verify-ca":
                    ctx.check_hostname = False
            connect_args["ssl"] = ctx

    return url, connect_args


_engine_url, _connect_args = _build_async_engine_args(settings.database_url)
engine = create_async_engine(_engine_url, connect_args=_connect_args, pool_pre_ping=True)
SessionFactory = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionFactory() as session:
        yield session

