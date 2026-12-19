import { useEffect, useState } from 'react'

export default function App() {
  const [health, setHealth] = useState(null)
  const [backendOnline, setBackendOnline] = useState(false)

  const [selectedFile, setSelectedFile] = useState(null)
  const [pasteSource, setPasteSource] = useState('notes.txt')
  const [pasteText, setPasteText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [messages, setMessages] = useState([])

  async function refreshHealth() {
    try {
      const res = await fetch('/api/health')
      if (!res.ok) throw new Error('Backend error')
      const data = await res.json()
      setHealth(data)
      setBackendOnline(true)
    } catch {
      setBackendOnline(false)
      setHealth(null)
    }
  }

  useEffect(() => {
    refreshHealth()
  }, [])

  async function handleFileUpload(e) {
    e.preventDefault()
    if (!selectedFile) return
    setUploading(true)
    setErrorMsg('')
    setStatusMsg('')

    try {
      const formData = new FormData()
      formData.append('file', selectedFile)
      const res = await fetch('/api/upload', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      setStatusMsg(data.message)
      setSelectedFile(null)
      await refreshHealth()
    } catch (err) {
      setErrorMsg(err.message)
    } finally {
      setUploading(false)
    }
  }

  async function handleTextUpload(e) {
    e.preventDefault()
    if (!pasteText.trim()) return
    setUploading(true)
    setErrorMsg('')
    setStatusMsg('')

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: pasteText, source: pasteSource || 'pasted-text' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Indexing failed')
      setStatusMsg(data.message)
      setPasteText('')
      await refreshHealth()
    } catch (err) {
      setErrorMsg(err.message)
    } finally {
      setUploading(false)
    }
  }

  async function handleClear() {
    setErrorMsg('')
    setStatusMsg('')
    try {
      const res = await fetch('/api/clear', { method: 'POST' })
      const data = await res.json()
      setStatusMsg(data.message)
      await refreshHealth()
    } catch (err) {
      setErrorMsg(err.message)
    }
  }

  async function handleAsk(e) {
    e.preventDefault()
    const trimmed = question.trim()
    if (!trimmed || asking) return

    setErrorMsg('')
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }])
    setQuestion('')
    setAsking(true)

    try {
      const res = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, top_k: 4 }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Query failed')

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.answer,
          model: data.model,
          sources: data.sources || [],
        },
      ])
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Error: ${err.message}`, sources: [] },
      ])
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="app-shell">
      <header className="header">
        <div>
          <h1>Groq RAG Assistant</h1>
          <div className="header-sub">
            Upload documents or paste text, then ask grounded questions via Groq
          </div>
        </div>
        <div className="status-pills">
          <span className="pill">
            <span className={`dot ${backendOnline ? 'ok' : 'err'}`} />
            Backend: {backendOnline ? 'Connected' : 'Offline'}
          </span>
          <span className="pill">
            <span className={`dot ${health?.groq_configured ? 'ok' : 'warn'}`} />
            Groq Key: {health?.groq_configured ? 'Configured' : 'Missing (.env)'}
          </span>
          <span className="pill">
            <span className={`dot ${health?.model ? 'ok' : 'warn'}`} />
            Model: {health?.model || 'Missing (.env)'}
          </span>
          <span className="pill">Chunks: {health?.total_chunks ?? 0}</span>
        </div>
      </header>

      <div className="grid">
        <aside className="card">
          <h2>1. Knowledge Base</h2>

          <form onSubmit={handleFileUpload}>
            <label className="section-label">Upload File (.txt, .md, .pdf)</label>
            <div className="row">
              <input
                type="file"
                accept=".txt,.md,.pdf,.csv,.json"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              />
              <button className="btn" type="submit" disabled={!selectedFile || uploading}>
                Upload
              </button>
            </div>
          </form>

          <form onSubmit={handleTextUpload}>
            <label className="section-label">Or Paste Text</label>
            <input
              type="text"
              placeholder="Source name (e.g. handbook.txt)"
              value={pasteSource}
              onChange={(e) => setPasteSource(e.target.value)}
              style={{ marginBottom: 8 }}
            />
            <textarea
              placeholder="Paste any document text here..."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <button
              className="btn"
              type="submit"
              disabled={!pasteText.trim() || uploading}
              style={{ marginTop: 8, width: '100%' }}
            >
              {uploading ? 'Indexing...' : 'Index Text'}
            </button>
          </form>

          {statusMsg && <div className="feedback">{statusMsg}</div>}
          {errorMsg && <div className="feedback error">{errorMsg}</div>}

          <div>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="section-label" style={{ margin: 0 }}>
                Indexed Sources ({health?.sources?.length ?? 0})
              </span>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={handleClear}
                disabled={!health?.total_chunks}
                style={{ padding: '4px 10px', fontSize: '0.78rem' }}
              >
                Clear
              </button>
            </div>
            {health?.sources?.length ? (
              <ul className="source-list">
                {health.sources.map((src) => (
                  <li key={src} className="source-item">
                    {src}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="header-sub">No documents indexed yet.</div>
            )}
          </div>
        </aside>

        <main className="card chat-card">
          <h2>2. Ask Questions</h2>

          <div className="messages">
            {messages.length === 0 ? (
              <div className="empty-state">
                Index a document on the left, then ask a question below.
              </div>
            ) : (
              messages.map((msg, idx) => (
                <div key={idx} className={`msg ${msg.role}`}>
                  <div className="msg-role">
                    {msg.role === 'user' ? 'You' : `Assistant${msg.model ? ` (${msg.model})` : ''}`}
                  </div>
                  <div className="msg-content">{msg.content}</div>
                  {msg.sources && msg.sources.length > 0 && (
                    <details className="sources-box">
                      <summary>Retrieved Context ({msg.sources.length} chunks)</summary>
                      {msg.sources.map((src) => (
                        <div key={src.id} className="chunk-card">
                          <div className="chunk-meta">
                            {src.source} — Chunk #{src.id} (score: {src.score})
                          </div>
                          <div>{src.text}</div>
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAsk} className="row">
            <input
              type="text"
              placeholder="Ask something about your indexed documents..."
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
            />
            <button className="btn" type="submit" disabled={asking || !question.trim()}>
              {asking ? 'Thinking...' : 'Ask'}
            </button>
          </form>
        </main>
      </div>
    </div>
  )
}
