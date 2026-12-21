"""Fixed-window per-user rate limits stored in Redis, so limits hold across all API replicas."""

import time

from fastapi import HTTPException, status

from app.core.redis import get_redis


def enforce(bucket: str, user_id: str, limit_per_minute: int) -> None:
    if limit_per_minute <= 0:
        return
    window = int(time.time() // 60)
    key = f"rl:{bucket}:{user_id}:{window}"
    redis = get_redis()
    pipe = redis.pipeline()
    pipe.incr(key)
    pipe.expire(key, 90)
    count, _ = pipe.execute()
    if int(count) > limit_per_minute:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Rate limit exceeded, try again shortly",
                            headers={"Retry-After": str(60 - int(time.time()) % 60)})
