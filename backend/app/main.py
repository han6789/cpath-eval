import logging
import time
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException
from sqlalchemy import text
from app.adapters.graph import GraphUnavailable
from app.config import get_settings
from app.db import SessionLocal
from app.api.routes import router, ok
from app.api.teacher import router as teacher_router
from app.api.materials import router as materials_router
from app.api.curriculum import router as curriculum_router
from app.api.course_extraction import router as extraction_router
from app.api.lesson_content import router as lesson_router
from app.api.problem_authoring import router as problem_authoring_router
from app.api.student_learning import router as student_learning_router
from app.api.course_management import router as course_management_router
from app.api.chat_stream import router as chat_stream_router
from app.api.questions import router as questions_router
from app.api.book_analysis import router as book_analysis_router
from app.api.course_plans import router as course_plans_router
from app.api.course_bodies import router as course_bodies_router
from app.api.adaptive_learning import router as adaptive_learning_router
from app.api.teaching_tasks import router as teaching_tasks_router
from app.api.classrooms import router as classrooms_router
from app.services.oj_timing import elapsed_ms, emit

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
# httpx2/httpcore2 are pulled in by the knowledge engine's transitive deps and used by
# starlette's TestClient; keep transport URL/query noise out of logs (privacy).
logging.getLogger("httpx2").setLevel(logging.WARNING)
logging.getLogger("httpcore2").setLevel(logging.WARNING)
app = FastAPI(
    title="CPathEval API", version="3.8.0-rc.10", description="C语言课程教学、自适应学习规划、在线编程评测与AI学伴；API 前缀 /api/v1"
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins.split(","),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(router)
app.include_router(teacher_router)
app.include_router(materials_router)
app.include_router(curriculum_router)
app.include_router(extraction_router)
app.include_router(lesson_router)
app.include_router(problem_authoring_router)
app.include_router(student_learning_router)
app.include_router(course_management_router)
app.include_router(chat_stream_router)
app.include_router(questions_router)
app.include_router(book_analysis_router)
app.include_router(course_plans_router)
app.include_router(course_bodies_router)
app.include_router(adaptive_learning_router)
app.include_router(teaching_tasks_router)
app.include_router(classrooms_router)


@app.middleware("http")
async def oj_request_timing(request: Request, call_next):
    tracked = (
        request.url.path == "/api/v1/submissions"
        and request.method == "POST"
        or (
            request.method == "GET"
            and request.url.path.startswith("/api/v1/submissions/")
            and request.url.path.count("/") == 4
        )
    )
    if not tracked:
        return await call_next(request)
    started = time.perf_counter()
    response = await call_next(request)
    duration = elapsed_ms(started)
    response.headers["Server-Timing"] = f"oj_api;dur={duration}"
    emit(
        "api_response_headers",
        getattr(request.state, "submission_id", None),
        method=request.method,
        status=response.status_code,
        api_to_headers_ms=duration,
    )
    return response


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc):
    return JSONResponse(
        status_code=exc.status_code,
        content={"data": None, "meta": {}, "error": {"code": f"HTTP_{exc.status_code}", "message": str(exc.detail)}},
    )


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    fields = [{"field": ".".join(str(x) for x in e["loc"]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(
        status_code=422,
        content={
            "data": None,
            "meta": {},
            "error": {"code": "VALIDATION_ERROR", "message": "参数校验失败", "fields": fields},
        },
    )


@app.exception_handler(GraphUnavailable)
async def graph_error(request, exc):
    return JSONResponse(
        status_code=503, content={"data": None, "meta": {}, "error": {"code": "GRAPH_UNAVAILABLE", "message": str(exc)}}
    )


@app.exception_handler(Exception)
async def internal_error(request, exc):
    logging.getLogger(__name__).error("Unhandled API error on %s (%s)", request.url.path, type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={
            "data": None,
            "meta": {},
            "error": {"code": "INTERNAL_ERROR", "message": "服务器处理失败，请联系管理员检查日志"},
        },
    )


@app.get("/api/v1/health")
def health():
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
            from app.schema_readiness import schema_status

            schema = schema_status(db.connection())
    except Exception:
        return JSONResponse(
            status_code=503,
            content={"data": None, "meta": {}, "error": {"code": "DATABASE_UNAVAILABLE", "message": "数据库不可用"}},
        )
    if not schema["ready"]:
        return JSONResponse(
            status_code=503,
            content={
                "data": {"status": "schema_not_ready", "schema": schema},
                "meta": {},
                "error": {"code": "SCHEMA_NOT_READY", "message": schema["message"]},
            },
        )
    s = get_settings()
    return ok(
        {
            "status": "ok",
            "schema": schema,
            "database": "sqlite_dev" if s.database_url.startswith("sqlite") else "postgresql",
            "graph_backend": s.graph_backend,
            "judge_configured": bool(s.judge0_url),
            "feedback_mode": "llm" if s.llm_base_url and s.llm_model else "rules",
            "demo_accounts_enabled": s.allow_demo_accounts,
        }
    )
