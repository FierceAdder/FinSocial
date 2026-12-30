"""
FinSocial Gen-AI Service
FastAPI + Google Gen AI SDK (google-genai) + pgvector RAG
"""
import os
import hmac
import asyncio
import logging
from typing import Optional
from datetime import datetime
from contextlib import asynccontextmanager

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
import json

from gemini_llm import (
    GEMINI_MODEL,
    gemini_model_chain,
    generate_stream_sse_lines,
    generate_text,
    gemini_result_payload,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

DATABASE_URL = os.environ.get("DATABASE_URL", "")
GEMINI_API_KEY = (
    (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
)

# ── Embedding model (sentence-transformers, 384d) ──────────────────────────────
embedder = None
try:
    from sentence_transformers import SentenceTransformer
    embedder = SentenceTransformer("all-MiniLM-L6-v2")
    logger.info("Sentence transformer loaded")
except Exception as e:
    logger.warning("Could not load sentence-transformers: %s", e)

# ── pgvector store ─────────────────────────────────────────────────────────────
vector_store = None
if DATABASE_URL and embedder:
    try:
        from langchain_postgres import PGVector
        from langchain_community.embeddings import HuggingFaceEmbeddings

        lc_embedder = HuggingFaceEmbeddings(model_name="all-MiniLM-L6-v2")
        vector_store = PGVector(
            embeddings=lc_embedder,
            collection_name="documents",
            connection=DATABASE_URL,
            use_jsonb=True,
        )
        logger.info("pgvector store connected")
    except Exception as e:
        logger.warning("pgvector store unavailable: %s", e)

# ── LLM: google-genai Client (API key from GEMINI_API_KEY) ───────────────────
gemini_client = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global gemini_client
    gemini_client = None
    if GEMINI_API_KEY:
        try:
            from google import genai

            gemini_client = genai.Client(api_key=GEMINI_API_KEY)
            chain = gemini_model_chain()
            logger.info(
                "Gemini client initialized (chain=%s)",
                " → ".join(chain) if chain else GEMINI_MODEL,
            )
        except Exception as e:
            logger.warning("Gemini client failed to initialize: %s", e)
    else:
        logger.warning(
            "No GEMINI_API_KEY or GOOGLE_API_KEY — /chat and related routes will use canned fallbacks. "
            "Add GEMINI_API_KEY to gen-ai-service/.env for live Gemini."
        )
    yield


app = FastAPI(title="FinSocial Gen-AI Service", lifespan=lifespan)

if not os.environ.get("INTERNAL_SERVICE_KEY", "").strip():
    logger.warning("INTERNAL_SERVICE_KEY is not set: POST requests are not authenticated")


@app.middleware("http")
async def require_internal_key(request: Request, call_next):
    key = os.environ.get("INTERNAL_SERVICE_KEY", "").strip()
    if request.method == "POST" and key:
        sent = request.headers.get("X-Internal-Key", "")
        if not hmac.compare_digest(sent.encode(), key.encode()):
            return JSONResponse({"error": "Unauthorized"}, status_code=401)
    return await call_next(request)


def get_context(query: str, k: int = 5) -> str:
    """Retrieve top-k relevant documents from pgvector."""
    if vector_store:
        try:
            docs = vector_store.similarity_search(query, k=k)
            return "\n\n".join([d.page_content for d in docs])
        except Exception as e:
            logger.warning("Vector search failed: %s", e)
    return ""


# ── Request schemas ────────────────────────────────────────────────────────────

class IngestRequest(BaseModel):
    content: str
    source: str = "forum"
    sourceId: Optional[str] = None
    ticker: Optional[str] = None
    tickerTags: list[str] = []


class ChatRequest(BaseModel):
    message: str
    history: list = []
    stream: bool = False


class SuggestAnswerRequest(BaseModel):
    questionTitle: str
    questionBody: str
    tags: list[str] = []


class SummarizeNewsRequest(BaseModel):
    title: str
    description: Optional[str] = None
    content: Optional[str] = None
    url: Optional[str] = None


class TribeBotRequest(BaseModel):
    message: str
    channelName: str = "general"
    history: list = []


# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.get("/health")
def health_check():
    chain = gemini_model_chain()
    return {
        "status": "ok",
        "service": "gen-ai-service",
        "embedder_loaded": embedder is not None,
        "vector_store_ready": vector_store is not None,
        "llm_ready": gemini_client is not None,
        "gemini_key_configured": bool(GEMINI_API_KEY),
        "gemini_model": chain[0] if chain else GEMINI_MODEL,
        "gemini_model_chain": chain,
    }


@app.post("/ingest")
async def ingest(req: IngestRequest):
    """Embed a document and store in pgvector for RAG retrieval."""
    if not vector_store:
        raise HTTPException(status_code=503, detail="Vector store not available")

    try:
        from langchain_core.documents import Document
        doc = Document(
            page_content=req.content,
            metadata={
                "source": req.source,
                "sourceId": req.sourceId or "",
                "ticker": req.ticker or "",
                "tickerTags": json.dumps(req.tickerTags),
                "createdAt": datetime.utcnow().isoformat(),
            },
        )
        vector_store.add_documents([doc])
        return {"success": True}
    except Exception as e:
        logger.error("Ingest failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/chat")
async def chat(req: ChatRequest):
    """Main FinBot chat endpoint. Streams if req.stream=True."""
    context = get_context(req.message)

    system_prompt = """You are FinBot, an expert AI assistant for FinSocial — a community-driven virtual brokerage platform focused on Indian stock markets (NSE/BSE).

You help users with:
- Stock analysis (fundamental & technical)
- Portfolio management and optimization
- Understanding market concepts (candlesticks, RSI, MACD, Bollinger Bands, P/E, etc.)
- Community signals interpretation
- Indian market specifics (SEBI, NSE, BSE, Nifty, Sensex)

Rules:
- Be concise but educational
- Always mention that trades are virtual/simulated
- Never give real financial advice; always clarify these are educational insights
- Use ₹ for Indian Rupees
- Reference specific FinSocial features (Signal Board, Tribe Rooms, etc.) when relevant"""

    if context:
        system_prompt += f"\n\n## Relevant context from community:\n{context}"

    history_text = ""
    for h in req.history[-6:]:  # Keep last 3 turns
        role = h.get("role", "user")
        content = h.get("content", "")
        history_text += f"\n{role.capitalize()}: {content}"

    full_prompt = f"{system_prompt}\n\nConversation:{history_text}\n\nUser: {req.message}\nFinBot:"

    if gemini_client:
        try:
            if req.stream:
                chunks, model = await asyncio.to_thread(
                    generate_stream_sse_lines, gemini_client, full_prompt
                )
                if chunks and model:
                    return StreamingResponse(iter(chunks), media_type="text/event-stream")

            text, model = await asyncio.to_thread(generate_text, gemini_client, full_prompt)
            if text and model:
                return gemini_result_payload(text, model, reply_key="reply")
        except Exception as e:
            logger.error("Gemini chat error: %s", e)

    # Keyword fallback when LLM is unavailable
    msg = req.message.lower()
    if any(w in msg for w in ["portfolio", "optimize", "rebalance"]):
        reply = "For portfolio optimization, I recommend reviewing your sector allocation. Head to the Portfolio page and click 'Optimize' to get AI-powered rebalancing suggestions based on Modern Portfolio Theory."
    elif any(w in msg for w in ["reliance", "reli"]):
        reply = "Reliance Industries (RELIANCE.NS) is in the Energy sector. Check the Signal Board on the Stocks page for the latest ML-generated BUY/SELL signal with technical reasoning."
    elif any(w in msg for w in ["rsi", "macd", "bollinger", "sma"]):
        reply = "RSI (14-period) measures momentum: below 30 = oversold (buy signal), above 70 = overbought (sell signal). MACD tracks trend strength. All these indicators are computed live on the Stocks page!"
    elif any(w in msg for w in ["beginner", "start", "new"]):
        reply = "Welcome to FinSocial! Start with the Beginner's Lounge Tribe Room to ask questions. Check the Signal Board for trade ideas, and begin with small quantities to understand the platform."
    else:
        reply = "I'm FinBot! I can help with stock analysis, portfolio questions, market concepts, or explain any FinSocial feature. What would you like to know?"

    return {"reply": reply, "source": "fallback"}


@app.post("/suggest-answer")
async def suggest_answer(req: SuggestAnswerRequest):
    """AI-powered answer suggestion for Q&A Forum."""
    context = get_context(f"{req.questionTitle} {req.questionBody}", k=5)

    prompt = f"""You are an expert Indian stock market educator helping answer a community question on FinSocial.

Question: {req.questionTitle}

Details: {req.questionBody}

Tags: {', '.join(req.tags) if req.tags else 'None'}

{("Relevant community context:" + context) if context else ""}

Provide a helpful, educational answer (3-5 sentences). Be specific, use examples where possible, and explain any jargon. Focus on practical, actionable insights for Indian markets."""

    if gemini_client:
        try:
            text, model = await asyncio.to_thread(generate_text, gemini_client, prompt)
            if text and model:
                payload = gemini_result_payload(text, model, reply_key="suggestion")
                return {"suggestion": payload["suggestion"], "source": payload["source"], "gemini_model": payload["gemini_model"]}
        except Exception as e:
            logger.error("AI suggest error: %s", e)

    return {
        "suggestion": f"Based on the question about {req.questionTitle[:50]}, here is a general perspective: Focus on understanding the fundamentals first, then look at technical signals for timing. The FinSocial Signal Board can provide additional context. Check the Beginner's Lounge Tribe Room for community perspectives on this topic."
    }


@app.post("/summarize-news")
async def summarize_news(req: SummarizeNewsRequest):
    """Summarize a news article and identify affected tickers."""
    text = f"{req.title}. {req.description or ''} {req.content or ''}"[:2000]

    prompt = f"""Summarize this financial news article in exactly 2 concise sentences for retail investors. Then list any NSE/BSE stock tickers affected (use NSE format like RELIANCE.NS). Return JSON only.

Article: {text}

Return format: {{"summary": "...", "tickers": ["TICKER.NS", ...]}}"""

    if gemini_client:
        try:
            content, model = await asyncio.to_thread(generate_text, gemini_client, prompt)
            if content and model:
                raw = content.strip()
                if raw.startswith("{"):
                    data = json.loads(raw)
                else:
                    import re
                    match = re.search(r"\{.*\}", raw, re.DOTALL)
                    data = json.loads(match.group()) if match else {"summary": raw, "tickers": []}
                data["source"] = gemini_result_payload(content, model)["source"]
                data["gemini_model"] = model
                return data
        except Exception as e:
            logger.error("News summarization error: %s", e)

    return {
        "summary": f"{req.title}. Market participants are monitoring this development for potential impact on related sectors.",
        "tickers": [],
    }


@app.post("/tribe-bot")
async def tribe_bot(req: TribeBotRequest):
    """FinBot response for @finbot mentions in Tribe rooms."""
    context = get_context(req.message, k=3)

    prompt = f"""You are FinBot in the FinSocial Tribe room '{req.channelName}'. A user mentioned you with: "{req.message}"

{("Context from knowledge base:" + chr(10) + context) if context else ""}

Respond briefly (2-3 sentences max) and helpfully. This is a live chat, so be conversational."""

    if gemini_client:
        try:
            text, model = await asyncio.to_thread(generate_text, gemini_client, prompt)
            if text and model:
                payload = gemini_result_payload(text, model, reply_key="reply")
                return {"reply": payload["reply"], "source": payload["source"], "gemini_model": payload["gemini_model"]}
        except Exception as e:
            logger.error("Tribe bot error: %s", e)

    return {
        "reply": f"Thanks for mentioning me in {req.channelName}! I can help with stock analysis, portfolio questions, and market concepts. What would you like to know?"
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=5002, log_level="info")
