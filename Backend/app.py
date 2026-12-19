import math
import os
import re
from collections import Counter
from typing import Dict, List, Tuple

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from groq import Groq
from pypdf import PdfReader

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

app = Flask(__name__)
CORS(app)

CHUNK_SIZE = 600
CHUNK_OVERLAP = 100

# In-memory store for document chunks: {"id": int, "source": str, "text": str}
documents_store: List[Dict] = []


def tokenize(text: str) -> List[str]:
    """Lowercase alphanumeric tokenization for TF-IDF retrieval."""
    return re.findall(r"\b[a-z0-9]+\b", text.lower())


def chunk_text(text: str, chunk_size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> List[str]:
    """Split text into overlapping character chunks, preferring sentence/word boundaries."""
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: List[str] = []
    start = 0
    while start < len(cleaned):
        end = min(start + chunk_size, len(cleaned))
        if end < len(cleaned):
            # Try breaking at a space so words aren't cut in half
            last_space = cleaned.rfind(" ", start, end)
            if last_space > start + chunk_size // 2:
                end = last_space
        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(cleaned):
            break
        start = max(end - overlap, start + 1)
    return chunks


def extract_text_from_file(file_storage) -> str:
    """Extract plain text from uploaded .pdf, .txt, .md, .csv, or .json files."""
    filename = (file_storage.filename or "").lower()
    if filename.endswith(".pdf"):
        reader = PdfReader(file_storage.stream)
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n".join(pages)
    return file_storage.read().decode("utf-8", errors="ignore")


def retrieve_top_k(query: str, k: int = 4) -> List[Tuple[Dict, float]]:
    """Rank stored chunks against query using TF-IDF cosine similarity."""
    if not documents_store:
        return []

    query_tokens = tokenize(query)
    if not query_tokens:
        return []

    num_docs = len(documents_store)
    doc_tokens_list = [tokenize(doc["text"]) for doc in documents_store]

    # Document frequency for all terms across stored chunks
    df: Counter = Counter()
    for tokens in doc_tokens_list:
        df.update(set(tokens))

    def tfidf_vector(tokens: List[str]) -> Dict[str, float]:
        tf = Counter(tokens)
        total = len(tokens) or 1
        vec: Dict[str, float] = {}
        for term, count in tf.items():
            idf = math.log((num_docs + 1) / (df.get(term, 0) + 1)) + 1.0
            vec[term] = (count / total) * idf
        return vec

    def cosine_similarity(v1: Dict[str, float], v2: Dict[str, float]) -> float:
        dot = sum(v1[t] * v2[t] for t in v1 if t in v2)
        if dot == 0.0:
            return 0.0
        norm1 = math.sqrt(sum(val * val for val in v1.values()))
        norm2 = math.sqrt(sum(val * val for val in v2.values()))
        if norm1 == 0.0 or norm2 == 0.0:
            return 0.0
        return dot / (norm1 * norm2)

    q_vec = tfidf_vector(query_tokens)
    scored = []
    for doc, d_tokens in zip(documents_store, doc_tokens_list):
        score = cosine_similarity(q_vec, tfidf_vector(d_tokens))
        scored.append((doc, score))

    scored.sort(key=lambda item: item[1], reverse=True)
    return scored[:k]


@app.get("/api/health")
def health():
    api_key_set = bool(os.getenv("GROQ_API_KEY") and os.getenv("GROQ_API_KEY") != "your_groq_api_key_here")
    configured_model = (os.getenv("GROQ_MODEL") or "").strip()
    sources = sorted({doc["source"] for doc in documents_store})
    return jsonify({
        "status": "ok",
        "groq_configured": api_key_set,
        "model": configured_model,
        "total_chunks": len(documents_store),
        "sources": sources,
    })


@app.post("/api/upload")
def upload_document():
    """Ingest either an uploaded file (multipart/form-data) or raw text JSON."""
    added_chunks = 0
    source_name = "pasted-text"

    if "file" in request.files:
        uploaded = request.files["file"]
        if not uploaded.filename:
            return jsonify({"error": "No file selected"}), 400
        source_name = uploaded.filename
        try:
            text = extract_text_from_file(uploaded)
        except Exception as exc:
            return jsonify({"error": f"Failed to read file: {exc}"}), 400
    else:
        payload = request.get_json(silent=True) or {}
        text = payload.get("text", "")
        source_name = payload.get("source") or "pasted-text"

    chunks = chunk_text(text)
    if not chunks:
        return jsonify({"error": "No readable text found to index"}), 400

    next_id = len(documents_store) + 1
    for idx, chunk in enumerate(chunks):
        documents_store.append({
            "id": next_id + idx,
            "source": source_name,
            "text": chunk,
        })
        added_chunks += 1

    return jsonify({
        "message": f"Indexed {added_chunks} chunk(s) from '{source_name}'.",
        "added_chunks": added_chunks,
        "total_chunks": len(documents_store),
        "sources": sorted({doc["source"] for doc in documents_store}),
    })


@app.post("/api/clear")
def clear_documents():
    documents_store.clear()
    return jsonify({"message": "Cleared all indexed documents.", "total_chunks": 0, "sources": []})


@app.post("/api/query")
def query_rag():
    payload = request.get_json(silent=True) or {}
    question = (payload.get("question") or "").strip()
    model = (os.getenv("GROQ_MODEL") or "").strip()
    top_k = int(payload.get("top_k") or 4)

    if not question:
        return jsonify({"error": "Question is required."}), 400

    api_key = os.getenv("GROQ_API_KEY")
    if not api_key or api_key == "your_groq_api_key_here":
        return jsonify({"error": "GROQ_API_KEY is not configured in Backend/.env"}), 500

    if not model:
        return jsonify({"error": "GROQ_MODEL is not configured in Backend/.env"}), 500

    if not documents_store:
        return jsonify({"error": "No documents indexed yet. Upload a document or paste text first."}), 400

    results = retrieve_top_k(question, k=top_k)
    context_blocks = [
        f"[Source: {doc['source']} | Chunk #{doc['id']} | Score: {score:.3f}]\n{doc['text']}"
        for doc, score in results
    ]
    context_text = "\n\n---\n\n".join(context_blocks)

    system_prompt = (
        "You are a helpful RAG assistant. Answer the user's question using ONLY the provided context. "
        "If the context does not contain the answer, clearly say that the provided documents do not contain enough information. "
        "Cite the source name when helpful."
    )
    user_prompt = f"Context:\n{context_text}\n\nQuestion: {question}"

    try:
        client = Groq(api_key=api_key)
        completion = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.2,
            max_tokens=1024,
        )
        answer = completion.choices[0].message.content
    except Exception as exc:
        return jsonify({"error": f"Groq API error: {exc}"}), 502

    return jsonify({
        "answer": answer,
        "model": model,
        "sources": [
            {
                "id": doc["id"],
                "source": doc["source"],
                "score": round(score, 4),
                "text": doc["text"],
            }
            for doc, score in results
        ],
    })


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
