import { useState, useRef } from 'react';
import { apiRequest } from '../api.js';

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score and run rate?',
  'Who is the top bowler?',
  'How many boundaries have been hit?',
  'What is the weather tomorrow?'
];

export function AskMatch({ matchId, isOffline }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [speakAloud, setSpeakAloud] = useState(false);
  const recognitionRef = useRef(null);

  const SpeechRec =
    typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  async function askQuestionText(rawText) {
    const q = String(rawText || question).trim();
    if (!q || isOffline) return;

    setError('');
    setLoading(true);
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        body: { question: q }
      });
      const entry = { id: Date.now(), question: q, answer: res.answer, refused: Boolean(res.refused) };
      setHistory((prev) => [entry, ...prev]);
      setQuestion('');

      if (speakAloud && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(res.answer);
        window.speechSynthesis.speak(utterance);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function toggleVoiceAsk() {
    if (!SpeechRec) {
      setError('Voice recognition is not supported in this browser (try Chrome or Edge).');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setError('');
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        askQuestionText(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setError('Could not capture voice audio. Check microphone permissions.');
    };
    rec.onend = () => {
      setListening(false);
    };

    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="panel-body">
      <div className="ask-header">
        <div>
          <h3>Ask the Match (Grounded AI)</h3>
          <p className="muted">Answers strictly from stored match balls; refuses external or unrecorded stats.</p>
        </div>
        <label className="toggle-label">
          <input
            type="checkbox"
            checked={speakAloud}
            onChange={(e) => setSpeakAloud(e.target.checked)}
          />
          <span>Read aloud</span>
        </label>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          askQuestionText(question);
        }}
        className="ask-form"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={loading || isOffline}
          aria-label="Ask a question about this match"
          placeholder="Ask about top scorer, overs, run rate..."
        />
        <button
          type="button"
          className={`btn-ghost mic-btn ${listening ? 'listening' : ''}`}
          onClick={toggleVoiceAsk}
          aria-pressed={listening}
          aria-label={listening ? 'Stop voice question' : 'Ask using voice microphone'}
          title="Voice Ask the Match"
          disabled={isOffline}
        >
          {listening ? '● Listening' : '🎤 Voice'}
        </button>
        <button type="submit" className="btn-primary" disabled={loading || isOffline}>
          {loading ? 'Asking...' : 'Ask'}
        </button>
      </form>

      <div className="chip-row" aria-label="Suggested questions">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="chip-btn"
            disabled={loading || isOffline}
            onClick={() => askQuestionText(q)}
          >
            {q}
          </button>
        ))}
      </div>

      <div className="qa-list">
        {history.length === 0 ? (
          <div className="empty-state">
            <strong>Ask anything recorded in the scorecard</strong>
            <p>Tap a quick question or use the microphone button above.</p>
          </div>
        ) : (
          history.map((item) => (
            <div key={item.id} className={`qa-item ${item.refused ? 'refused' : ''}`}>
              <div className="qa-q">Q: {item.question}</div>
              <div className="qa-a">
                <span className={`pill ${item.refused ? 'pill-warn' : 'pill-live'}`}>
                  {item.refused ? 'Out of Scope / Refused' : 'Grounded DB Answer'}
                </span>
                <p>{item.answer}</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
