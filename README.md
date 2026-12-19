# Groq RAG Application

A basic Retrieval-Augmented Generation (RAG) web app with:
- **Backend/** — Python Flask API (`app.py`) with TF-IDF chunk retrieval and Groq LLM generation.
- **Frontend/** — React + Vite UI for uploading documents/text, inspecting retrieved context chunks, and chatting with Groq models.

## Setup

### 1. Backend
```powershell
cd Backend
copy .env.example .env
# Edit .env and set your GROQ_API_KEY from https://console.groq.com
.\.venv\Scripts\python app.py
```
The backend runs on `http://127.0.0.1:5000`.

### 2. Frontend
```powershell
cd Frontend
npm run dev
```
The frontend runs on `http://localhost:5173` and proxies `/api/*` requests to `http://127.0.0.1:5000`.
