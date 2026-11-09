from functools import lru_cache
from typing import Literal
from pydantic import Field, model_validator

from pydantic_settings import BaseSettings, SettingsConfigDict
from .algorithms.planning_policy import PlanningPolicy
from .algorithms.adjustment_policy import AdjustmentPolicy


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")
    database_url: str = "sqlite:///./cpatheval.db"
    graph_backend: Literal["sql", "neo4j"] = "sql"
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = ""
    neo4j_database: str = ""  # Empty selects the authenticated user's home database.
    judge0_url: str = ""
    judge0_api_key: str = ""
    judge0_auth_header: str = "X-Auth-Token"
    judge0_language_id: int = 50
    judge0_poll_interval: float = Field(default=1.0, ge=0, le=10)
    judge0_poll_limit: int = Field(default=60, ge=1, le=600)
    judge0_inflight_tests: int = Field(default=3, ge=1, le=4)
    judge0_deadline_seconds: int = Field(default=120, ge=15, le=300)
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    chat_max_output_tokens: int = Field(default=4096, ge=1024, le=8192)
    chat_answer_quality_enabled: bool = True
    chat_timeout_seconds: int = Field(default=60, ge=15, le=120)
    embedding_base_url: str = "https://api.siliconflow.cn/v1"
    embedding_api_key: str = ""
    embedding_model: str = "BAAI/bge-m3"
    embedding_dim: int = Field(default=1024, ge=2, le=16384)
    # Single formal knowledge chain: RAG-Anything (LightRAG engine). SQL stays authoritative
    # for sources/permissions; engine indexes are derived, scope-isolated and rebuildable.
    # Enabled in the delivered deployment/acceptance configuration; the legacy dense/rag2
    # path remains only as a rollback fallback until the post-acceptance cleanup removes it.
    knowledge_engine_enabled: bool = False
    knowledge_engine_dir: str = "./knowledge_engine"
    knowledge_engine_max_async: int = Field(default=4, ge=1, le=16)
    knowledge_engine_chunk_top_k: int = Field(default=6, ge=1, le=20)
    knowledge_engine_timeout_seconds: int = Field(default=180, ge=30, le=600)
    rag_min_similarity: float = Field(default=0.45, ge=0, le=1)
    rag_mode: Literal["dense", "rag2"] = "dense"
    rag_reranker_enabled: bool = False
    rag_reranker_base_url: str = ""
    rag_reranker_api_key: str = ""
    rag_reranker_model: str = "BAAI/bge-reranker-v2-m3"
    rag_graph_enabled: bool = False
    rag_graph_depth: int = Field(default=1, ge=1, le=2)
    rag_context_chars: int = Field(default=4500, ge=1000, le=10000)
    allow_demo_accounts: bool = False
    demo_password: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    token_hours: int = 12
    max_pending_per_user: int = 3
    # Historical research workflows are retained for data compatibility only.
    # The 3.6 teaching product does not plan routes or infer mastery.
    legacy_learning_enabled: bool = False
    worker_stale_seconds: int = 600
    path_policy: PlanningPolicy = Field(default_factory=PlanningPolicy)
    adjustment_policy: AdjustmentPolicy = Field(default_factory=AdjustmentPolicy)

    @model_validator(mode="after")
    def queue_lease(self):
        if self.worker_stale_seconds <= self.judge0_deadline_seconds + 30:
            raise ValueError("WORKER_STALE_SECONDS 必须大于单用例评测期限加30秒，防止有效任务被误判中断")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
