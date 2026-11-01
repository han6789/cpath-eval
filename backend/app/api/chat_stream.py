"""SSE transport for the existing checked tutor contract.

Provider deltas report progress only. Content is released after schema, source and
current-permission validation, exactly as with POST /chat. Never simulate tokens.
"""

import asyncio
import json
from queue import Empty, Queue
from threading import Event, Thread

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, sessionmaker

from app.db import get_db
from app.models import User
from app.schemas import ChatInput
from app.security import current_user
from app.services.chat import chat

router = APIRouter(prefix="/api/v1")


class StreamCancelled(RuntimeError):
    pass


@router.post("/chat/stream")
def stream_chat(payload: ChatInput, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    events, cancelled = Queue(maxsize=128), Event()
    factory = sessionmaker(bind=db.get_bind(), expire_on_commit=False)
    user_id = user.id

    def send(event, data):
        if cancelled.is_set():
            raise StreamCancelled()
        # A slow reader must not hold a thread or let the queue grow indefinitely.
        from queue import Full
        try:
            events.put((event, data), timeout=1)
        except Full:
            raise StreamCancelled() from None

    def work():
        try:
            with factory() as session:
                learner = session.get(User, user_id)
                if learner is None:
                    raise HTTPException(401, "请重新登录")
                size, notified = 0, 0

                def delta(text):
                    nonlocal size, notified
                    if cancelled.is_set():
                        raise StreamCancelled()
                    size += len(text)
                    if size - notified >= 120:
                        send("progress", {"characters": size, "message": "模型正在生成，回答将在来源核对后显示"})
                        notified = size

                send("status", {"message": "正在检索课程资料并核对学习上下文"})
                result = chat(session, learner, payload, on_delta=delta)
                send("result", result)
        except StreamCancelled:
            pass
        except HTTPException as exc:
            send("error", {"status": exc.status_code, "message": str(exc.detail)})
        except Exception:
            if not cancelled.is_set():
                send("error", {"status": 500, "message": "问答服务暂时不可用，请核对对话历史后重试"})
        finally:
            if not cancelled.is_set():
                send("done", {})

    async def body():
        thread = Thread(target=work, daemon=True, name="tutor-stream")
        thread.start()
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event, data = events.get_nowait()
                except Empty:
                    await asyncio.sleep(0.05)
                    continue
                yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                if event == "done":
                    break
        finally:
            cancelled.set()

    return StreamingResponse(body(), media_type="text/event-stream", headers={
        "Cache-Control": "no-store", "X-Accel-Buffering": "no",
    })
