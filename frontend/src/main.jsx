import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const API = 'https://nexio-backend-xv4l.onrender.com/api';
const VAPID_PUBLIC_KEY = 'BJtR8MtmEvDgHgGVtjcRwA2pkjIuuPJhZOa4TyZEumY1r8AlaQ2EZBAYIFjqCMZivDFo-FGjrI3YJn3ZRcvPdqM'

async function api(path, options = {}) {
  const token = localStorage.getItem('pp_token');

  const res = await fetch(API + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });

  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }

  return data;
}

function urlBase64ToUint8Array(s) {
  const padding = '='.repeat((4 - s.length % 4) % 4);
  const raw = atob(
    (s + padding).replace(/-/g, '+').replace(/_/g, '/')
  );

  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

function App() {
  const [token, setToken] = useState(localStorage.getItem('pp_token'));
  const [page, setPage] = useState('chat');
  const [authMode, setAuthMode] = useState('login');
  const [reminderTime, setReminderTime] = useState('18:00');
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [alarmRinging, setAlarmRinging] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showReminder, setShowReminder] = useState(false);
  const [name, setName] = useState(
    localStorage.getItem('pp_name') || 'Student'
  );

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Hi! I am NEXIO. Ask me anything about Java, Python, C, C++, web development, aptitude, interviews, resumes, projects, or your studies.'
    }
  ]);

  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  // Automatically remove notification messages after 3 seconds
  useEffect(() => {
    if (!notice) return;

    const timer = setTimeout(() => {
      setNotice('');
    }, 3000);

    return () => clearTimeout(timer);
  }, [notice]);
  const chatboxRef = useRef(null);
  const alarmAudioContextRef = useRef(null);
  const alarmIntervalRef = useRef(null); // daily time-check timer
  const alarmSoundIntervalRef = useRef(null); // repeating ringtone timer
  const lastAlarmDateRef = useRef('');

  useEffect(() => {
    return () => {
      if (alarmSoundIntervalRef.current) clearInterval(alarmSoundIntervalRef.current);
      if (alarmIntervalRef.current) clearInterval(alarmIntervalRef.current);
      if (alarmAudioContextRef.current) {
        alarmAudioContextRef.current.close().catch(() => { });
      }
    };
  }, []);
  useEffect(() => {
    if (chatboxRef.current) {
      chatboxRef.current.scrollTo({
        top: chatboxRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  }, [messages.length]);
  const [progress, setProgress] = useState({
    questions: 0,
    replies: 0,
    active_days: 0,
    quiz_history: []
  });
  // Format quiz date and time in IST
  function formatAttendedAt(value) {
    if (!value) return 'Date unavailable';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return 'Date unavailable';
    }

    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date);

    const get = type => parts.find(p => p.type === type)?.value;

    return `${get('weekday')}, ${get('day')} ${get('month')} ${get('year')} ${get('hour')}:${get('minute')}:${get('second')} IST`;
  }

  // SUBJECT-WISE QUIZ PROGRESS
  function getSubject(title = '') {
    const value = title.toLowerCase();

    const subjects = [
      {
        name: 'Artificial Intelligence',
        patterns: [
          /\bartificial intelligence\b/,
          /\bai\b/
        ]
      },
      {
        name: 'C++',
        patterns: [
          /\bc\+\+\b/,
          /\bcpp\b/
        ]
      },
      {
        name: 'Java',
        patterns: [/\bjava\b/]
      },
      {
        name: 'Python',
        patterns: [/\bpython\b/]
      },
      {
        name: 'C',
        patterns: [/(^|[^a-z0-9])c([^a-z0-9]|$)/]
      },
      {
        name: 'CN',
        patterns: [
          /\bcn\b/,
          /\bcomputer networks?\b/,
          /\bnetworking\b/
        ]
      },
      {
        name: 'DBMS',
        patterns: [
          /\bdbms\b/,
          /\bdatabase management\b/
        ]
      },
      {
        name: 'Web Development',
        patterns: [
          /\bweb development\b/,
          /\bhtml\b/,
          /\bcss\b/,
          /\bjavascript\b/
        ]
      },
      {
        name: 'Aptitude',
        patterns: [/\baptitude\b/]
      },
      {
        name: 'DSA',
        patterns: [
          /\bdsa\b/,
          /\bdata structures\b/,
          /\balgorithms\b/
        ]
      }
    ];

    const matched = subjects.find(subject =>
      subject.patterns.some(pattern => pattern.test(value))
    );

    return matched ? matched.name : 'Other';
  }

  const quizHistory = progress.quiz_history || [];

  const totalQuizzes = quizHistory.length;

  const totalMarks = quizHistory.reduce(
    (sum, quiz) => sum + Number(quiz.correct || 0),
    0
  );

  const totalQuestions = quizHistory.reduce(
    (sum, quiz) => sum + Number(quiz.total_questions || 0),
    0
  );

  const overallPercentage = totalQuestions
    ? Math.round((totalMarks / totalQuestions) * 100)
    : 0;

  const achievements = quizHistory.filter(
    quiz => Number(quiz.percentage || 0) >= 80
  ).length;

  const subjectProgress = {};

  quizHistory.forEach(quiz => {
    const subject = getSubject(quiz.title);

    if (!subjectProgress[subject]) {
      subjectProgress[subject] = {
        quizzes: 0,
        marks: 0,
        total: 0
      };
    }

    subjectProgress[subject].quizzes += 1;
    subjectProgress[subject].marks += Number(quiz.correct || 0);
    subjectProgress[subject].total += Number(quiz.total_questions || 0);
  });

  function continueSubject(subject) {
    setQuestion(
      `Create a 5-question quiz on ${subject} for placement preparation.`
    );
    setPage('chat');
  }

  // LOGIN AND REGISTER
  async function auth(e) {
    e.preventDefault();
    setNotice('');

    try {
      const data = await api(
        authMode === 'login' ? '/login' : '/register',
        {
          method: 'POST',
          body: JSON.stringify({ name, email, password })
        }
      );

      localStorage.setItem('pp_token', data.token);
      localStorage.setItem('pp_name', data.name);

      setToken(data.token);
      setName(data.name);

    } catch (err) {
      setNotice(err.message);
    }
  }

  // SEND CHAT MESSAGE
  async function send(e) {
    e.preventDefault();

    if (!question.trim() || busy) return;

    const q = question.trim();

    setQuestion('');

    setMessages(m => [
      ...m,
      { role: 'user', text: q }
    ]);

    setBusy(true);

    try {
      const d = await api('/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: q
        })
      });

      // If backend returns a quiz, create an interactive quiz message.
      if (d.type === 'quiz' && d.quiz) {
        setMessages(m => [
          ...m,
          {
            role: 'assistant',
            type: 'quiz',
            text: d.answer,
            quiz: d.quiz,
            selectedAnswers: {},
            result: null,
            submitting: false
          }
        ]);
      } else {
        setMessages(m => [
          ...m,
          {
            role: 'assistant',
            text: d.answer
          }
        ]);
      }

    } catch (err) {
      setMessages(m => [
        ...m,
        {
          role: 'assistant',
          text: err.message
        }
      ]);
    } finally {
      setBusy(false);
    }
  }

  // SELECT A QUIZ ANSWER
  function selectAnswer(messageIndex, questionIndex, optionIndex) {
    setMessages(prev => {
      const updated = [...prev];
      const current = updated[messageIndex];

      if (!current || current.result || current.submitting) {
        return prev;
      }

      updated[messageIndex] = {
        ...current,
        selectedAnswers: {
          ...(current.selectedAnswers || {}),
          [questionIndex]: optionIndex
        }
      };

      return updated;
    });
  }

  // SUBMIT QUIZ
  async function submitQuiz(messageIndex) {
    const msg = messages[messageIndex];

    if (!msg || !msg.quiz || msg.result || msg.submitting) {
      return;
    }

    const questions = msg.quiz.questions || [];
    const answers = msg.selectedAnswers || {};

    if (questions.length === 0) {
      setNotice('No questions found in this quiz.');
      return;
    }

    // Check whether every question has an answer.
    const unanswered = questions
      .map((_, index) => index)
      .filter(index => answers[index] === undefined);

    if (unanswered.length > 0) {
      setNotice(
        `Please select an option for question(s): ${unanswered.map(i => i + 1).join(', ')}`
      );
      return;
    }

    setNotice('');

    setMessages(prev =>
      prev.map((item, index) =>
        index === messageIndex
          ? { ...item, submitting: true }
          : item
      )
    );

    try {
      const answersById = {};

      questions.forEach((q, index) => {
        answersById[q.id] = answers[String(index)];
      });

      const data = await api('/quiz/submit', {
        method: 'POST',
        body: JSON.stringify({
          quiz_id: msg.quiz.quiz_id,
          answers: answersById
        })
      });

      setMessages(prev =>
        prev.map((item, index) =>
          index === messageIndex
            ? {
              ...item,
              submitting: false,
              result: data
            }
            : item
        )
      );

      await loadProgress();

    } catch (err) {
      setNotice(err.message);

      setMessages(prev =>
        prev.map((item, index) =>
          index === messageIndex
            ? { ...item, submitting: false }
            : item
        )
      );
    }
  }

  // LOAD STUDENT PROGRESS
  async function loadProgress() {
    try {
      const data = await api('/progress');

      setProgress({
        questions: data.questions || 0,
        replies: data.replies || 0,
        active_days: data.active_days || 0,
        quiz_history: data.quiz_history || []
      });

    } catch (e) {
      setNotice(e.message);
    }
  }

  useEffect(() => {
    if (token && page === 'progress') {
      loadProgress();
    }
  }, [token, page]);

  // Repeating NEXIO alarm. The in-app STOP button and notification STOP action
  // both call stopStudyAlarm().
  const alarmActiveRef = useRef(false);

  function playStudyAlarm() {
    if (alarmActiveRef.current) return;

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    setAlarmRinging(true);
    alarmActiveRef.current = true;

    if (!AudioContextClass) {
      setNotice('This browser does not support alarm audio. Keep the reminder notification enabled.');
      return;
    }

    try {
      if (!alarmAudioContextRef.current) {
        alarmAudioContextRef.current = new AudioContextClass();
      }
      const ctx = alarmAudioContextRef.current;

      const playAlarmCycle = () => {
        if (!alarmActiveRef.current || ctx.state !== 'running') return;

        [0, 0.32, 0.64].forEach((delay) => {
          const start = ctx.currentTime + delay;
          const oscillator = ctx.createOscillator();
          const gain = ctx.createGain();

          oscillator.type = 'square';
          oscillator.frequency.setValueAtTime(880, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(0.18, start + 0.025);
          gain.gain.setValueAtTime(0.18, start + 0.20);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);

          oscillator.connect(gain);
          gain.connect(ctx.destination);
          oscillator.start(start);
          oscillator.stop(start + 0.30);
        });
      };

      if (alarmSoundIntervalRef.current) clearInterval(alarmSoundIntervalRef.current);

      ctx.resume().then(() => {
        // The user may have pressed STOP while resume() was pending.
        if (!alarmActiveRef.current) return;
        playAlarmCycle();
        alarmSoundIntervalRef.current = setInterval(playAlarmCycle, 1200);
      }).catch((err) => {
        console.warn('Alarm audio was blocked by the browser:', err);
        setNotice('Tap the NEXIO page once and allow sound to play.');
      });
    } catch (err) {
      console.warn('Alarm sound is unavailable:', err);
      setNotice('Unable to play alarm audio in this browser.');
    }
  }

  function stopStudyAlarm() {
    alarmActiveRef.current = false;

    if (alarmSoundIntervalRef.current) {
      clearInterval(alarmSoundIntervalRef.current);
      alarmSoundIntervalRef.current = null;
    }

    // Suspend the audio context immediately so already-scheduled beeps stop too.
    if (alarmAudioContextRef.current && alarmAudioContextRef.current.state === 'running') {
      alarmAudioContextRef.current.suspend().catch(() => { });
    }

    setAlarmRinging(false);
  }

  // Receive push events from the service worker while this NEXIO page is open.
  // This makes the in-app alarm popup appear when the phone/desktop receives
  // the reminder notification, instead of showing only an OS notification.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const handleServiceWorkerMessage = (event) => {
      if (event.data?.type === 'NEXIO_START_ALARM') {
        playStudyAlarm();
        setNotice('Your study time is now! Time to start studying. 📚');
      }
      if (event.data?.type === 'NEXIO_STOP_ALARM') {
        stopStudyAlarm();
      }
    };

    navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
    };
  }, []);


  // Plays the alarm at the selected time while the NEXIO page is open.
  useEffect(() => {
    if (!token || !reminderEnabled || !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
      if (alarmIntervalRef.current) clearInterval(alarmIntervalRef.current);
      alarmIntervalRef.current = null;
      return;
    }

    const checkStudyTime = () => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(new Date());
      const part = (type) => parts.find((item) => item.type === type)?.value;
      const today = `${part('year')}-${part('month')}-${part('day')}`;
      const current = `${part('hour')}:${part('minute')}`;

      if (current === reminderTime && lastAlarmDateRef.current !== today) {
        lastAlarmDateRef.current = today;
        playStudyAlarm();
        setNotice('Your study time is now! Time to start studying. 📚');
      }
    };

    checkStudyTime();
    alarmIntervalRef.current = setInterval(checkStudyTime, 1000);
    return () => {
      if (alarmIntervalRef.current) clearInterval(alarmIntervalRef.current);
      alarmIntervalRef.current = null;
    };
  }, [token, reminderEnabled, reminderTime]);

  // LOAD SAVED DAILY REMINDER SETTINGS
  async function loadReminderStatus() {
    try {
      const data = await api('/reminders/status');
      setReminderEnabled(!!data.enabled);
      setReminderTime(data.time || '18:00');
    } catch (e) {
      console.error('Unable to load reminder settings:', e);
    }
  }

  useEffect(() => {
    if (token) {
      loadReminderStatus();
    }
  }, [token]);

  // ENABLE DAILY REMINDER
  async function enableReminder() {
    setNotice('');

    // Unlock browser audio during the user's click on Enable/Update Reminder.
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        if (!alarmAudioContextRef.current) {
          alarmAudioContextRef.current = new AudioContextClass();
        }
        await alarmAudioContextRef.current.resume();
      }
    } catch (audioError) {
      console.warn('Could not unlock alarm audio:', audioError);
    }

    try {
      if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
      ) {
        throw new Error('Your browser does not support notifications.');
      }

      if (Notification.permission !== 'granted') {
        const permission = await Notification.requestPermission();

        if (permission !== 'granted') {
          throw new Error('Please allow browser notifications.');
        }
      }

      const registration =
        await navigator.serviceWorker.register('/sw.js');

      // Reuse an existing subscription if available.
      let subscription =
        await registration.pushManager.getSubscription();

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey:
            urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        });
      }

      const result = await api('/reminders/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          subscription: subscription.toJSON(),
          time: reminderTime
        })
      });

      setReminderEnabled(true);
      setNotice(result.message);
      setShowReminder(false);

    } catch (e) {
      setNotice(e.message);
    }
  }

  // DISABLE DAILY REMINDER
  async function disableReminder() {
    try {
      const result = await api('/reminders/disable', {
        method: 'POST'
      });

      setReminderEnabled(false);
      setNotice(result.message);
      setShowReminder(false);
      setShowNotifications(false);

    } catch (e) {
      setNotice(e.message);
    }
  }
  // LOGOUT
  function logout() {
    localStorage.removeItem('pp_token');
    localStorage.removeItem('pp_name');

    setToken(null);
    setPage('chat');
  }

  // LOGIN SCREEN
  if (!token) {
    return (
      <main className="auth">
        <section className="auth-card">

          <div className="brand-lockup">
            <img
              src="/nexio.png"
              alt="NEXIO Logo"
              className="nexio-logo-image"
            />
            <div className="brand-name">NEXIO</div>
          </div>

          <h1>
            {authMode === 'login'
              ? 'Welcome back'
              : 'Create your account'}
          </h1>

          <p>Learn. Practice. Succeed.</p>

          <form onSubmit={auth}>

            {authMode === 'register' && (
              <input
                placeholder="Full name"
                value={name === 'Student' ? '' : name}
                onChange={e => setName(e.target.value)}
                required
              />
            )}

            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />

            <input
              type="password"
              placeholder="Password (min 8 characters)"
              value={password}
              onChange={e => setPassword(e.target.value)}
              minLength="8"
              required
            />

            <button>
              {authMode === 'login' ? 'Login' : 'Register'}
            </button>

          </form>

          {notice && <p className="notice">{notice}</p>}

          <p
            className="switch"
            onClick={() => {
              setAuthMode(
                authMode === 'login' ? 'register' : 'login'
              );
              setNotice('');
            }}
          >
            {authMode === 'login'
              ? 'New here? Create an account'
              : 'Already registered? Login'}
          </p>

        </section>
      </main>
    );
  }

  // MAIN APPLICATION
  return (
    <div className="layout">

      <aside>

        <div className="brand-lockup">
          <img
            src="/nexio.png"
            alt="NEXIO Logo"
            className="nexio-sidebar-logo"
          />
          <div className="brand-name">NEXIO</div>
        </div>



        <button
          className={page === 'chat' ? 'nav active' : 'nav'}
          onClick={() => setPage('chat')}
        >
          ◉ AI Chatbot
        </button>

        <button
          className={page === 'progress' ? 'nav active' : 'nav'}
          onClick={() => setPage('progress')}
        >
          ▤ My Progress
        </button>

        <div className="side-bottom">
          <button className="nav" onClick={logout}>
            ↪ Log out
          </button>
        </div>

      </aside>

      <main className="main">
        <header className="top-header">

          <div>
            <span className="muted">Welcome back, {name}</span>

            <h1>
              {page === 'chat' ? 'Ask NEXIO' : 'My Progress'}
            </h1>
          </div>

          <div className="header-actions">

            {/* DAILY REMINDER CLOCK */}
            <div className="reminder-wrapper">

              <button
                className={`reminder-clock-btn ${reminderEnabled ? 'enabled' : ''}`}
                onClick={() => {
                  setShowReminder(!showReminder);
                  setShowNotifications(false);
                }}
                title="Daily Study Reminder"
                aria-label="Daily Study Reminder"
                aria-expanded={showReminder}
              >
                <svg
                  width="23"
                  height="23"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7V12L16 14" />
                </svg>

                {reminderEnabled && (
                  <span className="clock-status-dot"></span>
                )}
              </button>

              {showReminder && (
                <div className="reminder-dropdown">

                  <div className="reminder-dropdown-heading">
                    <span className="reminder-heading-icon">◷</span>
                    <div>
                      <h3>Study Reminder</h3>
                      <p>Stay consistent with your preparation</p>
                    </div>
                  </div>

                  <label htmlFor="header-reminder-time">
                    Daily reminder time
                  </label>

                  <input
                    id="header-reminder-time"
                    type="time"
                    value={reminderTime}
                    onChange={e => setReminderTime(e.target.value)}
                  />

                  <p className={reminderEnabled ? "reminder-active" : "reminder-inactive"}>
                    {reminderEnabled
                      ? `✓ Daily reminder enabled for ${reminderTime}`
                      : 'Your daily reminder is currently off.'}
                  </p>

                  <button
                    className="reminder-update-btn"
                    onClick={enableReminder}
                  >
                    {reminderEnabled ? 'Update Reminder' : 'Enable Reminder'}
                  </button>

                  {reminderEnabled && (
                    <button
                      className="reminder-disable-btn"
                      onClick={disableReminder}
                    >
                      Turn Off Reminder
                    </button>
                  )}

                </div>
              )}

            </div>


            {/* NOTIFICATION BELL */}
            <div className="notification-wrapper">

              <button
                className="notification-bell"
                onClick={() => {
                  setShowNotifications(!showNotifications);
                  setShowReminder(false);
                }}
                aria-label="Notifications"
              >
                🔔
                {reminderEnabled && (
                  <span className="notification-dot"></span>
                )}
              </button>

              {showNotifications && (
                <div className="notification-dropdown">

                  <h3>Notifications</h3>

                  {reminderEnabled ? (
                    <p>
                      ✓ Your daily study reminder is enabled for {reminderTime}.
                    </p>
                  ) : (
                    <p>
                      Your daily study reminder is currently disabled.
                      Enable it using the clock icon.
                    </p>
                  )}

                </div>
              )}

            </div>

            <div className="profile-info">
              <div className="profile-avatar">
                {name.charAt(0).toUpperCase()}
              </div>

              <span>{name}</span>
            </div>

          </div>

        </header>

        {notice && (
          <div className="notice">{notice}</div>
        )}

        {/* CHATBOT PAGE */}
        {page === 'chat' ? (

          <>
            <section className="chatbox" ref={chatboxRef}>

              {messages.map((m, i) => (

                <div
                  key={i}
                  className={'message ' + m.role}
                >

                  <b>
                    {m.role === 'user'
                      ? 'You'
                      : 'NEXIO'}
                  </b>

                  <div>{m.text}</div>

                  {/* INTERACTIVE QUIZ */}
                  {m.type === 'quiz' && m.quiz && (

                    <div className="quiz-card">

                      <h2 className="quiz-title">
                        {m.quiz.title}
                      </h2>

                      <p className="quiz-description">
                        Select one answer for each
                        question and submit your quiz.
                      </p>

                      {(m.quiz.questions || []).map(
                        (q, qi) => (

                          <div
                            className="quiz-question"
                            key={qi}
                          >

                            <h3>
                              {qi + 1}. {q.question}
                            </h3>

                            {(q.options || []).map(
                              (option, oi) => (

                                <label
                                  className="quiz-option"
                                  key={oi}
                                >

                                  <input
                                    type="radio"
                                    name={`quiz-${i}-${qi}`}
                                    checked={
                                      m.selectedAnswers?.[String(qi)] === oi
                                    }
                                    disabled={
                                      !!m.result ||
                                      m.submitting
                                    }
                                    onChange={() =>
                                      selectAnswer(
                                        i,
                                        qi,
                                        oi
                                      )
                                    }
                                  />

                                  <span>
                                    {option}
                                  </span>

                                </label>

                              )
                            )}

                          </div>

                        )
                      )}

                      {!m.result && (

                        <button
                          className="quiz-submit"
                          disabled={m.submitting}
                          onClick={() =>
                            submitQuiz(i)
                          }
                        >
                          {m.submitting
                            ? 'Submitting...'
                            : 'Submit Quiz'}
                        </button>

                      )}

                      {/* QUIZ RESULTS */}
                      {m.result && (

                        <div className="quiz-result">

                          <h2>
                            Quiz Completed!
                          </h2>

                          <div className="quiz-score">
                            {m.result.score ?? 0}
                            {' / '}
                            {m.result.total_questions ?? m.quiz.questions.length}
                          </div>

                          <p>
                            Correct answers: {
                              m.result.correct ?? 0
                            }
                          </p>

                          <p>
                            Incorrect answers: {
                              m.result.incorrect ?? 0
                            }
                          </p>

                          <p>
                            Percentage: {
                              m.result.percentage ?? 0
                            }%
                          </p>

                          <h3>
                            Answer Review
                          </h3>

                          {(m.result.results || []).map(
                            (r, ri) => (

                              <div
                                className={
                                  'quiz-explanation ' +
                                  (r.is_correct
                                    ? 'quiz-correct'
                                    : 'quiz-wrong')
                                }
                                key={ri}
                              >

                                <b>
                                  Question {ri + 1}
                                </b>

                                <p>
                                  {r.question}
                                </p>

                                <p>
                                  Your answer: {
                                    r.selected_answer ?? 'Not answered'
                                  }
                                </p>

                                <p>
                                  Correct answer: {
                                    r.correct_answer
                                  }
                                </p>

                                <p>
                                  Explanation: {
                                    r.explanation
                                  }
                                </p>

                              </div>

                            )
                          )}

                          <p className="quiz-locked">
                            ✓ This quiz has been
                            submitted.
                          </p>

                        </div>

                      )}

                    </div>

                  )}

                </div>

              ))}

              {busy && (
                <div className="message assistant">
                  Thinking…
                </div>
              )}

            </section>
            <form className="composer" onSubmit={send}>

              <input
                value={question}
                onChange={e => setQuestion(e.target.value)}
                placeholder="Ask anything — Java, Python, quiz, concepts, errors..."
              />

              <button
                className="send-button"
                type="submit"
                disabled={busy || !question.trim()}
                aria-label="Send message"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M22 2L11 13" />
                  <path d="M22 2L15 22L11 13L2 9L22 2Z" />
                </svg>
              </button>

            </form>

          </>

        ) : (

          <section className="progress">

            {/* OVERALL PROGRESS */}
            <div className="stats">

              <article>
                <strong>{totalQuizzes}</strong>
                <span>Total Quizzes Taken</span>
              </article>

              <article>
                <strong>{totalMarks}/{totalQuestions}</strong>
                <span>Total Marks</span>
              </article>

              <article>
                <strong>{overallPercentage}%</strong>
                <span>Overall Percentage</span>
              </article>

              <article>
                <strong>{achievements}</strong>
                <span>Achievements (80%+)</span>
              </article>

            </div>


            {/* SUBJECT-WISE PROGRESS */}
            <article className="subject-progress">

              <h2>Subject-wise Progress</h2>

              {Object.keys(subjectProgress).length > 0 ? (

                <div className="subject-grid">

                  {Object.entries(subjectProgress).map(([subject, data]) => {

                    const percentage = data.total
                      ? Math.round((data.marks / data.total) * 100)
                      : 0;

                    return (

                      <div className="subject-card" key={subject}>

                        <h3>{subject}</h3>

                        <p>
                          Quizzes completed: {data.quizzes}
                        </p>

                        <p>
                          Marks: {data.marks}/{data.total}
                        </p>

                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{ width: `${percentage}%` }}
                          ></div>
                        </div>

                        <div className="subject-footer">
                          <strong>{percentage}%</strong>

                          <button
                            onClick={() => continueSubject(subject)}
                          >
                            Continue →
                          </button>
                        </div>

                      </div>

                    );

                  })}

                </div>

              ) : (

                <p className="quiz-empty">
                  Complete your first quiz to see subject-wise progress.
                </p>

              )}

            </article>


            {/* QUIZ HISTORY */}
            <article className="quiz-history">

              <h2>My Quiz History</h2>

              {quizHistory.length > 0 ? (

                quizHistory.map((quiz, index) => (

                  <div className="quiz-history-item" key={index}>

                    <h3>{quiz.title || 'Quiz'}</h3>

                    <p>
                      Attended: {formatAttendedAt(
                        quiz.attended_at || quiz.date
                      )}
                    </p>

                    <p>
                      Score: {quiz.score ?? quiz.correct ?? 0}/
                      {quiz.total_questions ?? 0}
                    </p>

                    <p>
                      Correct: {quiz.correct ?? 0}
                      {' | '}
                      Incorrect: {quiz.incorrect ?? 0}
                    </p>

                    <p className="quiz-history-score">
                      Percentage: {quiz.percentage ?? 0}%
                    </p>

                  </div>

                ))

              ) : (

                <p className="quiz-empty">
                  No quiz attempts yet. Complete your first quiz in the AI Chatbot!
                </p>

              )}

            </article>



          </section>

        )}

      </main>

      {alarmRinging && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="nexio-alarm-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            background: 'rgba(10, 18, 28, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div style={{
            width: 'min(420px, 100%)',
            background: '#ffffff',
            color: '#18222F',
            borderRadius: '20px',
            padding: '32px 24px',
            textAlign: 'center',
            boxShadow: '0 20px 60px rgba(0,0,0,0.3)'
          }}>
            <div style={{ fontSize: '48px', marginBottom: '12px' }}>⏰</div>
            <h2 id="nexio-alarm-title" style={{ margin: '0 0 10px' }}>
              Your study time is now!
            </h2>
            <p style={{ margin: '0 0 22px', lineHeight: 1.5 }}>
              Time to start studying. Stop the alarm when you are ready.
            </p>
            <button
              type="button"
              onClick={stopStudyAlarm}
              style={{
                border: 0,
                borderRadius: '10px',
                padding: '13px 28px',
                background: '#10B981',
                color: '#ffffff',
                fontSize: '16px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              STOP ALARM
            </button>
          </div>
        </div>
      )}

    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);