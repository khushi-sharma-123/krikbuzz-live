type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};


import { useCallback, useEffect, useRef, useState } from 'react';
import Login from './pages/Login';
import HomePage from './pages/HomePage';
import Signup from './pages/Signup';
import { getCurrentUser, logout, authFetch, type User } from './services/auth';
import { applyBallToScoreboard } from './services/liveScore';
import CricketBall from './CricketBall';
import TeamsDirectory from './components/TeamsDirectory';
import { Activity, Radio, MessageSquareText, Clock3, Volume2, VolumeX, Play, Pause, RotateCcw, ShieldCheck, Gauge, ChartNoAxesColumn } from 'lucide-react';

type Scoreboard = {
  game: number | null;
  innings: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRate: number | null;
  maxOvers: number;
  inningsComplete: boolean;
  currentOver: {
    over: number;
    balls: string[];
    runs: number;
  } | null;
  nextOver: number | null;
  lastSeq: number;
};

type Match = {
  id: string;
  name: string;
  teamA: string;
  teamB: string;
  status: string;
  battingTeam: string | null;
  score: Scoreboard;
};

function teamFlag(team: string): string {
  const value = team.toLowerCase().replace(/[^a-z]/g, '');
  const flags: Record<string, string> = {
    india: '🇮🇳', australia: '🇦🇺', england: '🏴', pakistan: '🇵🇰',
    newzealand: '🇳🇿', southafrica: '🇿🇦', srilanka: '🇱🇰',
    bangladesh: '🇧🇩', afghanistan: '🇦🇫', westindies: '🏏',
    ireland: '🇮🇪', zimbabwe: '🇿🇼', nepal: '🇳🇵',
    netherlands: '🇳🇱', usa: '🇺🇸', unitedstates: '🇺🇸',
    thailand: '🇹🇭', philippines: '🇵🇭', singapore: '🇸🇬',
  };
  const matchedFlag = Object.entries(flags).find(([country]) => value === country || value.includes(country));
  return matchedFlag?.[1] ?? '🏏';
}

function formatProviderOvers(value?: number): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return '—';
  const wholeOvers = Math.floor(value);
  const balls = Math.round((value - wholeOvers) * 10);
  if (balls > 5) return '—';
  return `${wholeOvers}.${balls}`;
}

function providerInningsLabel(innings: { inning?: string }, match: { teams: string[] }, index: number): string {
  const sourceLabel = innings.inning?.trim();
  if (!sourceLabel) return `Innings ${index + 1}`;
  const matchingTeam = match.teams.find((team) => sourceLabel.toLocaleLowerCase().includes(team.toLocaleLowerCase()));
  return matchingTeam ?? sourceLabel;
}

function providerRunRate(runs?: number, overs?: number): string {
  if (runs === undefined || !Number.isFinite(runs) || overs === undefined) return '—';
  const formattedOvers = formatProviderOvers(overs);
  if (formattedOvers === '—') return '—';
  const [whole, balls] = formattedOvers.split('.').map(Number);
  const legalBalls = whole * 6 + balls;
  return legalBalls > 0 ? (runs * 6 / legalBalls).toFixed(2) : '—';
}

type ProviderMatch = {
  id: string;
  name: string;
  matchType: string | null;
  status: string;
  venue: string | null;
  date: string | null;
  teams: string[];
  teamInfo: { name: string; shortname?: string; img?: string }[];
  score: { r?: number; w?: number; o?: number; inning?: string }[];
  ballByBallEnabled: boolean;
  matchStarted: boolean;
  matchEnded: boolean;
};

type Ball = {
  type: 'ball';
  matchId: string;
  seq: number;
  game: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  label: string;
  isLegal: boolean;
  wicket: boolean;
  commentary: string | null;
  ts: string;
};

type CommentaryMessage = { type: 'commentary'; matchId: string; seq: number; commentary: string };

type ChatMessage = {
  type: 'chat';
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  ts: string;
};

type PredictionBucket = '0-5' | '6-10' | '11+';

type Prediction = {
  id: number;
  game: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  created_at: string;
};

type PredictionHistoryItem = Prediction & {
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
};

type LeaderboardEntry = {
  rank: number;
  user_id: string;
  name: string;
  points: number;
  predictions: number;
  exact_predictions: number;
};

function Dashboard({
  user,
  onLogout,
  onAdmin,
}: {
  user: User;
  onLogout: () => void;
  onAdmin?: () => void;
}) {
  const [match, setMatch] = useState<Match | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [askQuestion, setAskQuestion] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState('');
  const [inningsSummary, setInningsSummary] = useState<{ summary: string; highlights: string[]; score?: { runs: number; wickets: number; overs: string }; battingTeam?: string } | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [chatText, setChatText] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [providerMatches, setProviderMatches] = useState<ProviderMatch[]>([]);
  const [providerLoading, setProviderLoading] = useState(true);
  const [providerError, setProviderError] = useState('');
  const [providerCachedAt, setProviderCachedAt] = useState<string | null>(null);
  const [providerFilter, setProviderFilter] = useState<'live' | 'upcoming' | 'completed' | 'all'>('all');
  const [selectedProviderMatch, setSelectedProviderMatch] = useState<ProviderMatch | null>(null);
  const [showAllProviderMatches, setShowAllProviderMatches] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [connection, setConnection] = useState<
    'connecting' | 'live' | 'reconnecting'
  >('connecting');

  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [selectedBucket, setSelectedBucket] =
    useState<PredictionBucket | null>(null);
  const [predictionLoading, setPredictionLoading] = useState(false);
  const [predictionError, setPredictionError] = useState('');
  const [predictionMessage, setPredictionMessage] = useState('');
  const [predictionHistory, setPredictionHistory] = useState<PredictionHistoryItem[]>([]);
  const [showAllPredictionHistory, setShowAllPredictionHistory] = useState(false);


  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);

  const lastSeq = useRef(0);
  const [voiceCommentary, setVoiceCommentary] = useState(false);
  const lastSpokenSeq = useRef<number | null>(null);
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installMessage, setInstallMessage] = useState('');

  useEffect(() => {
    const online = () => setIsOnline(true);
    const offline = () => setIsOnline(false);
    const installable = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const installed = () => {
      setInstallPrompt(null);
      setInstallMessage('Krikbuzz Live has been installed on this device.');
    };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    window.addEventListener('beforeinstallprompt', installable);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      window.removeEventListener('beforeinstallprompt', installable);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  async function installApp() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallMessage(choice.outcome === 'accepted' ? 'Krikbuzz Live installation started.' : 'Installation was cancelled.');
    setInstallPrompt(null);
  }

  useEffect(() => {
    let cancelled = false;
    async function loadProviderMatches() {
      try {
        const response = await fetch('/api/cricket/matches');
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error === 'cricket_provider_not_configured'
            ? 'Cricket data API key is not configured on the server.'
            : 'Live provider matches are temporarily unavailable.');
        }
        if (!cancelled) {
          setProviderMatches(data.matches ?? []);
          setProviderCachedAt(data.cachedAt ?? null);
          setProviderError('');
        }
      } catch (err) {
        if (!cancelled) setProviderError(err instanceof Error ? err.message : 'Unable to load provider matches.');
      } finally {
        if (!cancelled) setProviderLoading(false);
      }
    }
    loadProviderMatches();
    return () => { cancelled = true; };
  }, [isOnline]);

  // Subscribe to the selected external match independently from the demo-match socket.
  // Provider updates are snapshots from CricketData, not fabricated ball events.
  useEffect(() => {
    if (!selectedProviderMatch) return;

    let socket: WebSocket | null = null;
    let stopped = false;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let reconnectDelay = 1000;

    function connect() {
      if (stopped) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(`provider:${selectedProviderMatch!.id}`)}`;
      socket = new WebSocket(url);

      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as
            | { type: 'provider_match'; match: ProviderMatch }
            | { type: 'provider_match_unavailable'; matchId: string };
          if (message.type === 'provider_match' && message.match.id === selectedProviderMatch!.id) {
            setSelectedProviderMatch(message.match);
            setProviderMatches((previous) => previous.map((item) => item.id === message.match.id ? message.match : item));
            setProviderCachedAt(new Date().toISOString());
            setProviderError('');
          } else if (message.type === 'provider_match_unavailable') {
            setProviderError('This provider match is no longer available in the current match feed.');
          }
        } catch {
          // Ignore malformed provider messages; the next snapshot can recover the view.
        }
      };

      socket.onopen = () => { reconnectDelay = 1000; };
      socket.onclose = () => {
        if (stopped) return;
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
      };
      socket.onerror = () => socket?.close();
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [selectedProviderMatch?.id]);

  useEffect(() => {
    let cancelled = false;
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setPushSupported(supported);
    if (!supported) return;
    fetch('/api/push/config')
      .then((response) => response.json())
      .then(async (config: { enabled: boolean }) => {
        if (cancelled) return;
        setPushConfigured(config.enabled);
        if (config.enabled) {
          const registration = await navigator.serviceWorker.register('/sw.js');
          const subscription = await registration.pushManager.getSubscription();
          if (!cancelled) setPushEnabled(Boolean(subscription));
        }
      })
      .catch(() => { if (!cancelled) setPushMessage('Unable to check notification settings.'); });
    return () => { cancelled = true; };
  }, []);

  function decodeVapidKey(value: string): ArrayBuffer {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const raw = window.atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (character) => character.charCodeAt(0)).buffer as ArrayBuffer;
  }

  async function toggleWicketAlerts() {
    if (!match || pushBusy) return;
    setPushBusy(true);
    setPushMessage('');
    try {
      const registration = await navigator.serviceWorker.register('/sw.js');
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        const response = await authFetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: existing.endpoint }),
        });
        if (!response.ok) throw new Error('Unable to disable wicket alerts.');
        await existing.unsubscribe();
        setPushEnabled(false);
        setPushMessage('Wicket alerts are turned off on this device.');
        return;
      }
      const configResponse = await fetch('/api/push/config');
      const config: { enabled: boolean; publicKey: string | null } = await configResponse.json();
      if (!config.enabled || !config.publicKey) throw new Error('Push notifications are not configured on the server yet.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Allow notifications in your browser to receive wicket alerts.');
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidKey(config.publicKey),
      });
      const response = await authFetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId: match.id, subscription: subscription.toJSON() }),
      });
      if (!response.ok) {
        await subscription.unsubscribe();
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error === 'push_not_configured' ? 'Push notifications are not configured on the server yet.' : 'Unable to save your notification subscription.');
      }
      setPushEnabled(true);
      setPushMessage('Wicket alerts enabled! You can now receive alerts when this match has a wicket.');
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'Unable to update notification settings.');
    } finally {
      setPushBusy(false);
    }
  }
  useEffect(() => {
    if (!voiceCommentary || !balls[0] || !('speechSynthesis' in window)) return;
    const ball = balls[0];
    const text = ball.commentary?.trim();
    // Ball events arrive before their commentary event. Wait for the real
    // commentary instead of speaking the numeric runs fallback (0, 1, etc.).
    if (!text || lastSpokenSeq.current === ball.seq) return;
    lastSpokenSeq.current = ball.seq;

    const synthesis = window.speechSynthesis;
    synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;
    utterance.onerror = (event) => console.warn('Commentary voice playback failed:', event.error);
    if (synthesis.paused) synthesis.resume();
    synthesis.speak(utterance);
  }, [voiceCommentary, balls[0]?.seq, balls[0]?.commentary]);

  const loadMatch = useCallback(async (matchId?: string) => {
    const response = await fetch('/api/matches');

    if (!response.ok) {
      throw new Error('Unable to load matches. Please try again.');
    }

    const data: { matches: Match[] } = await response.json();

    if (!data.matches.length) {
      setMatch(null);
      return;
    }

    const selected = matchId
      ? data.matches.find((item) => item.id === matchId) ?? data.matches[0]
      : data.matches.find((item) => item.id === 'demo') ?? data.matches[0];

    setMatch(selected);
    // Do not advance the replay cursor from a scoreboard snapshot: it may
    // include deliveries this client has not received over the socket.
  }, []);

  // Load the match and recent ball history.
  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      try {
        const response = await fetch('/api/matches');

        if (!response.ok) {
          throw new Error('Unable to load matches.');
        }

        const data: { matches: Match[] } = await response.json();

        if (!data.matches.length) {
          if (!cancelled) setMatch(null);
          return;
        }

        const selected =
          data.matches.find((item) => item.id === 'demo') ?? data.matches[0];

        if (cancelled) return;

        setMatch(selected);
        lastSeq.current = selected.score.lastSeq;

        const historyResponse = await fetch(
          `/api/matches/${selected.id}/balls?since=${Math.max(0, selected.score.lastSeq - 50)}&limit=100`,
        );

        if (historyResponse.ok) {
          const history: { balls: Ball[] } = await historyResponse.json();

          if (!cancelled) {
            // Live balls can arrive before this request finishes, so merge instead of replacing.
            setBalls((live) => {
              const bySeq = new Map([...history.balls, ...live].map((ball) => [ball.seq, ball]));
              return [...bySeq.values()].sort((a, b) => b.seq - a.seq).slice(0, 50);
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Something went wrong.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, []);

  // Connect to the live WebSocket and resume from the last received sequence.
  useEffect(() => {
    if (!match) return;

    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let reconnectDelay = 1000;

    function connect() {
      if (stopped) return;

      setConnection(reconnectDelay === 1000 ? 'connecting' : 'reconnecting');

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(match!.id)}&since=${lastSeq.current}`;

      socket = new WebSocket(url);

      socket.onopen = () => {
        reconnectDelay = 1000;
        setConnection('live');
      };

      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as Ball | ChatMessage | CommentaryMessage;

          if (message.type === 'commentary') {
            setBalls((previous) => previous.map((item) => item.seq === message.seq ? { ...item, commentary: message.commentary } : item));
            return;
          }

          if (message.type === 'chat') {
            setChatMessages((previous) =>
              previous.some((item) => item.id === message.id)
                ? previous
                : [...previous, message].slice(-100),
            );
            return;
          }

          const ball = message as Ball;
          if (ball.type !== 'ball' || ball.seq <= lastSeq.current) return;

          lastSeq.current = ball.seq;
          setBalls((previous) => [ball, ...previous].slice(0, 50));
          setMatch((previous) => previous ? {
            ...previous,
            battingTeam: ball.innings % 2 === 1 ? previous.teamA : previous.teamB,
            score: applyBallToScoreboard(previous.score, ball),
          } : previous);
        } catch {
          // Ignore malformed WebSocket messages.
        }
      };

      socket.onclose = () => {
        if (stopped) return;

        setConnection('reconnecting');
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 10000);
      };

      socket.onerror = () => {
        socket?.close();
      };
    }

    connect();

    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [match?.id]);

  // Determine the next over for which a prediction can be made.
  // When the second innings ends, the simulator has already advanced to a
  // fresh game; expose that new game's first innings/first over immediately.
  const completedGame = Boolean(
    match?.score.inningsComplete && match.score.innings === 2,
  );
  const predictionGame = match
    ? (match.score.game ?? 1) + (completedGame ? 1 : 0)
    : 1;

  const predictionInnings = match
    ? match.score.inningsComplete
      ? match.score.innings === 1
        ? 2
        : match.score.innings === 2
          ? 1
          : 0
      : match.score.innings ?? 1
    : 0;

  const predictionOver = match
    ? match.score.inningsComplete
      ? 0
      : match.score.nextOver ?? -1
    : -1;

  const canPredict =
    !!match &&
    match.status.toLowerCase() === 'live' &&
    predictionInnings > 0 &&
    predictionOver >= 0 &&
    predictionOver < match.score.maxOvers;

  // Retrieve the user's saved prediction whenever the active over changes.
  useEffect(() => {
    if (!match || !canPredict) {
      setPrediction(null);
      setSelectedBucket(null);
      return;
    }

    let cancelled = false;

    async function loadPrediction() {
      try {
        const response = await authFetch(
          `/api/matches/${match!.id}/predictions/me?game=${predictionGame}&innings=${predictionInnings}&over=${predictionOver}`,
        );

        if (!response.ok) {
          throw new Error('Could not load your prediction.');
        }

        const data: { prediction: Prediction | null } = await response.json();

        if (!cancelled) {
          setPrediction(data.prediction);
          setSelectedBucket(data.prediction?.bucket ?? null);
          setPredictionError('');
        }
      } catch {
        if (!cancelled) {
          setPredictionError('Unable to load your saved prediction.');
        }
      }
    }

    loadPrediction();

    return () => {
      cancelled = true;
    };
  }, [
    match?.id,
    canPredict,
    predictionGame,
    predictionInnings,
    predictionOver,
  ]);

  // Keep settled prediction outcomes visible after the active over changes.
  useEffect(() => {
    if (!match) {
      setPredictionHistory([]);
      return;
    }

    let cancelled = false;
    async function loadPredictionHistory() {
      try {
        const response = await authFetch(
          `/api/matches/${match!.id}/predictions/me/history`,
        );
        if (!response.ok) throw new Error('Unable to load prediction history.');
        const data: { predictions: PredictionHistoryItem[] } = await response.json();
        if (!cancelled) setPredictionHistory(data.predictions ?? []);
      } catch {
        // Keep the last successful history visible during transient failures.
      }
    }

    loadPredictionHistory();
    const timer = window.setInterval(loadPredictionHistory, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [match?.id]);

  // Load recent chat history for the selected match.
  useEffect(() => {
    if (!match) return;
    let cancelled = false;
    async function loadChat() {
      setChatError('');
      try {
        const response = await authFetch(`/api/matches/${match!.id}/chat`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.message ?? 'Unable to load chat history.');
        if (!cancelled) setChatMessages(data.messages ?? []);
      } catch (err) {
        if (!cancelled) setChatError(err instanceof Error ? err.message : 'Unable to load chat.');
      }
    }
    loadChat();
    return () => { cancelled = true; };
  }, [match?.id]);

  // Load and periodically refresh the public leaderboard.
  useEffect(() => {
    if (!match) return;

    let cancelled = false;

    async function loadLeaderboard() {
      try {
        const response = await fetch(
          `/api/matches/${match!.id}/leaderboard`,
        );

        if (!response.ok) {
          throw new Error('Unable to load leaderboard.');
        }

        const data: { leaderboard: LeaderboardEntry[] } =
          await response.json();

        if (!cancelled) {
          setLeaderboard(data.leaderboard);
          setLeaderboardLoading(false);
        }
      } catch {
        if (!cancelled) {
          setLeaderboardLoading(false);
        }
      }
    }

    loadLeaderboard();

    const timer = setInterval(loadLeaderboard, 10000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [match?.id]);

  async function submitChat(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!match || !chatText.trim() || chatLoading) return;
    const text = chatText.trim();
    setChatLoading(true);
    setChatError('');
    try {
      const response = await authFetch(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          message_rejected: data.reason ?? 'Your message was rejected by chat moderation.',
          moderation_unavailable: 'AI moderation is temporarily unavailable. Please try again.',
          rate_limit_exceeded: 'You have reached the chat limit. Please try again in 1 minute.',
          too_many_requests: 'You have reached the chat limit. Please try again in 1 minute.',
        };
        throw new Error(response.status === 429
          ? (messages[data.error] ?? 'You have reached the chat limit. Please try again in 1 minute.')
          : (messages[data.error] ?? data.message ?? 'Unable to send your message.'));
      }
      const saved = data.message as ChatMessage;
      setChatMessages((previous) =>
        previous.some((item) => item.id === saved.id)
          ? previous
          : [...previous, saved].slice(-100),
      );
      setChatText('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setChatLoading(false);
    }
  }

  async function loadInningsSummary() {
    if (!match || summaryLoading) return;
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const response = await authFetch(`/api/matches/${match.id}/summary`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? 'Unable to generate innings summary.');
      setInningsSummary(data);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to load innings summary.');
    } finally {
      setSummaryLoading(false);
    }
  }

  async function submitAsk(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!match || !askQuestion.trim() || askLoading) return;
    setAskLoading(true);
    setAskError('');
    setAskAnswer('');
    try {
      const response = await authFetch(`/api/matches/${match.id}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: askQuestion.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? 'Unable to answer your question.');
      setAskAnswer(data.answer);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Ask Match failed.');
    } finally {
      setAskLoading(false);
    }
  }

  // Submit a prediction.
  async function submitPrediction() {
    if (!match || !selectedBucket || !canPredict || prediction) return;

    setPredictionLoading(true);
    setPredictionError('');
    setPredictionMessage('');

    try {
      const response = await authFetch(
        `/api/matches/${match.id}/predictions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            innings: predictionInnings,
            over: predictionOver,
            bucket: selectedBucket,
          }),
        },
      );

      const data = await response.json();

      if (!response.ok) {
        if (data.error === 'already_predicted') {
          throw new Error('You have already predicted for this over.');
        }

        if (
          data.error === 'prediction_not_open' ||
          data.error === 'over_already_started'
        ) {
          throw new Error(
            'This over has already started. Predictions are now locked.',
          );
        }

        throw new Error(
          data.message || 'Unable to submit your prediction.',
        );
      }

      setPrediction(data.prediction);
      setPredictionMessage('Your prediction was submitted successfully!');
      setSelectedBucket(data.prediction.bucket);

    } catch (err) {
      setPredictionError(
        err instanceof Error ? err.message : 'Prediction failed.',
      );
    } finally {
      setPredictionLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#080d16] text-green-400">
        Loading Krikbuzz Live...
      </div>
    );
  }

  return (
    <div className="broadcast-app min-h-screen text-white">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-[#101a27]">
        <nav className="w-full flex items-center justify-between gap-3 px-4 py-4 sm:px-8 lg:px-10">
          <h1 className="text-xl font-black tracking-tight sm:text-2xl">
            <span className="text-green-400">KRiK</span>BUZZ LIVE
          </h1>

          <div className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
            <a className="kb-nav-link" href="#match-centre">Live centre</a>
            <a className="kb-nav-link" href="#teams-directory">Teams</a>
            <a className="kb-nav-link" href="#predictions">Predictions</a>
            <a className="kb-nav-link" href="#leaderboard">Leaderboard</a>
            <a className="kb-nav-link" href="#ai-studio">AI studio</a>
            <a className="kb-nav-link" href="#fan-chat">Fan zone</a>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="lg:hidden rounded-lg border border-emerald-200/20 px-3 py-2 text-sm font-bold text-emerald-100" aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(value => !value)}>{mobileNavOpen ? '✕' : '☰'}<span className="sr-only">Menu</span></button>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold">{user.name}</p>
              <p className="text-xs capitalize text-gray-400">{user.role}</p>
            </div>
            {onAdmin && (
              <button onClick={onAdmin} className="kb-admin-launch rounded-lg px-3 py-2 text-sm font-bold transition">
                Pro Scoring Console
              </button>
            )}
            <button
              onClick={onLogout}
              className="rounded-lg border border-red-400/30 px-3 py-2 text-sm text-red-400 transition hover:bg-red-400/10"
            >
              Logout
            </button>
          </div>
        </nav>
        {mobileNavOpen && (
          <nav className="grid grid-cols-2 gap-2 border-t border-emerald-200/10 bg-[#061810]/95 px-4 py-3 sm:grid-cols-3 lg:hidden" aria-label="Mobile navigation">
            {[
              ['Live centre', '#match-centre'],
              ['Teams', '#teams-directory'],
              ['Predictions', '#predictions'],
              ['Leaderboard', '#leaderboard'],
              ['AI studio', '#ai-studio'],
              ['Fan zone', '#fan-chat'],
            ].map(([label, href]) => (
              <a key={href} href={href} onClick={() => setMobileNavOpen(false)} className="kb-nav-link text-center">{label}</a>
            ))}
          </nav>
        )}
      </header>

      <main className="broadcast-shell w-full max-w-none space-y-6 px-4 py-8 sm:px-8 lg:px-10 2xl:px-14">
        {!isOnline && (
          <div role="status" className="flex items-center gap-3 rounded-xl border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
            <Activity size={18} />
            <span><strong>You're offline.</strong> Showing the last scorecard saved on this device. Live updates will resume when you're connected.</span>
          </div>
        )}
        {isOnline && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/20 bg-emerald-300/5 px-4 py-3">
            <div>
              <p className="text-sm font-bold text-emerald-100">Install Krikbuzz Live</p>
              <p className="mt-1 text-xs text-gray-400">Add the cricket match centre to your home screen for an app-like experience and offline scorecard access.</p>
              {installMessage && <p role="status" className="mt-1 text-xs text-emerald-200">{installMessage}</p>}
            </div>
            {installPrompt ? (
              <button type="button" onClick={installApp} className="rounded-lg bg-emerald-300 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-200">Install app</button>
            ) : (
              <span className="text-xs text-gray-400">Use your browser menu → Install app / Add to Home Screen.</span>
            )}
          </div>
        )}
        <section id="provider-matches" className="kb-provider-section scroll-mt-24 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">CricketData.org · external feed</p>
              <h2 className="mt-1 text-lg font-black sm:text-xl">Match centre</h2>
              <p className="mt-1 text-xs text-gray-400">Provider scorecards · updates may be delayed</p>
              <p className="mt-1 text-[11px] text-emerald-100/80">Your simulator match is shown separately below. The Live filter counts only matches currently marked live by CricketData.org.</p>
            </div>
            <div className="flex items-center gap-2">
              {providerCachedAt && <span className="hidden text-[10px] text-gray-500 sm:inline">Updated {new Date(providerCachedAt).toLocaleTimeString()}</span>}
              <button type="button" onClick={() => setShowAllProviderMatches(v => !v)} className="rounded-lg border border-emerald-300/30 px-3 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-300/10">
                {showAllProviderMatches ? 'Show less' : 'View all matches'}
              </button>
            </div>
          </div>
          {providerLoading ? (
            <p className="mt-4 rounded-xl bg-white/5 p-4 text-sm text-gray-400">Loading matches...</p>
          ) : providerError ? (
            <p role="status" className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-sm text-amber-200">{providerError} Your demo match centre is still available below.</p>
          ) : providerMatches.length === 0 ? (
            <p className="mt-4 rounded-xl bg-white/5 p-4 text-sm text-gray-400">No matches are currently available from the provider.</p>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter provider matches">
                {(['live','upcoming','completed','all'] as const).map(filter => (
                  <button key={filter} type="button" onClick={() => { setProviderFilter(filter); setShowAllProviderMatches(filter === 'all'); }} className={`rounded-full px-3 py-1.5 text-[11px] font-bold capitalize transition ${providerFilter === filter ? 'bg-emerald-300 text-emerald-950' : 'border border-emerald-200/15 bg-emerald-950/30 text-emerald-100/75 hover:bg-emerald-900/45'}`}>
                    {filter === 'all' ? 'All matches' : filter}
                    <span className="ml-1 opacity-70">({filter === 'live' ? providerMatches.filter(m => m.matchStarted && !m.matchEnded).length : filter === 'upcoming' ? providerMatches.filter(m => !m.matchStarted).length : filter === 'completed' ? providerMatches.filter(m => m.matchEnded).length : providerMatches.length})</span>
                  </button>
                ))}
              </div>
              {(() => {
                const filtered = providerMatches.filter(item => providerFilter === 'all' || (providerFilter === 'live' ? item.matchStarted && !item.matchEnded : providerFilter === 'upcoming' ? !item.matchStarted : item.matchEnded));
                const visible = showAllProviderMatches ? filtered : filtered.slice(0, 3);
                return visible.length ? (
                  <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {visible.map(item => (
                      <button key={item.id} type="button" onClick={() => setSelectedProviderMatch(item)} className="kb-provider-match group rounded-xl p-3 text-left transition hover:-translate-y-0.5 focus:outline-none focus:ring-2 focus:ring-emerald-300/60">
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-2 text-xs font-bold leading-snug text-white">{item.name}</span>
                          <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-black uppercase ${item.matchEnded ? 'bg-white/10 text-gray-400' : item.matchStarted ? 'bg-emerald-300/10 text-emerald-200' : 'bg-sky-300/10 text-sky-200'}`}>{item.matchEnded ? 'Result' : item.matchStarted ? 'Live' : 'Upcoming'}</span>
                        </div>
                        <div className="mt-3 space-y-1.5">
                          {item.score.slice(0,2).map((innings,index) => (
                            <div key={`${item.id}-${index}`} className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate text-gray-400">{providerInningsLabel(innings, item, index)}</span>
                              <strong className="shrink-0 tabular-nums text-white">{innings.r ?? '—'}/{innings.w ?? '—'} <span className="font-normal text-gray-500">({formatProviderOvers(innings.o)} ov)</span></strong>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t border-white/5 pt-2">
                          <span className="truncate text-[10px] text-gray-500">{item.matchType?.toUpperCase() ?? 'CRICKET'} · {item.date ?? 'Date TBA'}</span>
                          <span className="shrink-0 text-[10px] font-bold text-emerald-300 group-hover:text-emerald-200">{selectedProviderMatch?.id === item.id ? "Selected ✓" : "Select match ↗"}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : <p className="mt-3 rounded-xl bg-white/5 p-4 text-xs text-gray-400">No {providerFilter === 'all' ? '' : providerFilter + ' '}matches in this category right now.</p>;
              })()}
              <p className="mt-3 text-[10px] text-gray-500">Select a match to view its scorecard. Ball-by-ball coverage depends on the individual match.</p>
            </>
          )}
        </section>
        {selectedProviderMatch && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedProviderMatch(null); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="provider-match-title" className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-emerald-200/20 bg-[#071b13] p-5 shadow-[0_30px_100px_rgba(0,0,0,.55)] sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">Krikbuzz · Match centre</p>
                  <h2 id="provider-match-title" className="mt-2 text-xl font-black leading-tight text-white sm:text-2xl">{selectedProviderMatch.name}</h2>
                  <p className="mt-2 text-xs text-slate-400">{[selectedProviderMatch.matchType?.toUpperCase(), selectedProviderMatch.venue, selectedProviderMatch.date].filter(Boolean).join(' · ')}</p>
                </div>
                <button type="button" onClick={() => setSelectedProviderMatch(null)} aria-label="Close match details" className="shrink-0 rounded-xl border border-emerald-100/15 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-100 transition hover:bg-emerald-900/70">✕</button>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/15 bg-gradient-to-r from-emerald-950/80 via-[#102c22] to-[#173a2b] p-4 sm:p-5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-200/70">Match status</p>
                  <p className="mt-1 text-base font-bold text-white">{selectedProviderMatch.status || (selectedProviderMatch.matchEnded ? 'Match completed' : selectedProviderMatch.matchStarted ? 'Match in progress' : 'Match scheduled')}</p>
                </div>
                <span className={`rounded-full border px-3 py-1.5 text-[10px] font-black uppercase tracking-wider ${selectedProviderMatch.matchEnded ? 'border-slate-300/20 bg-slate-200/10 text-slate-200' : selectedProviderMatch.matchStarted ? 'border-rose-300/20 bg-rose-300/10 text-rose-200' : 'border-sky-300/20 bg-sky-300/10 text-sky-200'}`}>{selectedProviderMatch.matchEnded ? 'Completed' : selectedProviderMatch.matchStarted ? 'Live' : 'Upcoming'}</span>
              </div>
              <div className="mt-6 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">Innings breakdown</p>
                  <h3 className="mt-1 text-lg font-black text-white">Scorecard</h3>
                </div>
                <span className="text-[10px] font-semibold text-slate-400">{selectedProviderMatch.score.length} innings recorded</span>
              </div>
              {selectedProviderMatch.score.length ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {selectedProviderMatch.score.map((innings,index) => {
                    const inningsLabel = providerInningsLabel(innings, selectedProviderMatch, index);
                    const team = selectedProviderMatch.teamInfo.find(info => inningsLabel.toLowerCase().includes(info.name.toLowerCase()));
                    const runRate = providerRunRate(innings.r, innings.o);
                    return (
                      <article key={`${selectedProviderMatch.id}-detail-${index}`} className="overflow-hidden rounded-2xl border border-emerald-100/15 bg-gradient-to-br from-[#102b20] to-[#0a1c16]">
                        <div className="flex items-center gap-3 border-b border-emerald-100/10 px-4 py-3">
                          {team?.img ? <img src={team.img} alt="" className="h-8 w-8 rounded-full bg-white/10 object-contain" /> : <span className="text-2xl">{teamFlag(team?.name ?? inningsLabel)}</span>}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-white">{team?.name ?? inningsLabel}</p>
                            <p className="text-[10px] uppercase tracking-wider text-emerald-200/60">Innings {index+1}</p>
                          </div>
                        </div>
                        <div className="p-4">
                          <p className="text-3xl font-black tabular-nums tracking-tight text-white">{innings.r ?? '—'}<span className="text-emerald-300">/{innings.w ?? '—'}</span></p>
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <div className="rounded-lg bg-black/20 p-2.5"><p className="text-[10px] text-slate-400">Overs</p><p className="mt-1 text-sm font-bold text-slate-100">{formatProviderOvers(innings.o)}</p></div>
                            <div className="rounded-lg bg-black/20 p-2.5"><p className="text-[10px] text-slate-400">Run rate</p><p className="mt-1 text-sm font-bold text-emerald-200">{runRate}</p></div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-5 text-sm text-slate-400">Innings scores have not been published for this match yet.</p>}
              <div className="mt-5 rounded-2xl border border-emerald-200/15 bg-emerald-950/30 p-4">
                <div className="flex items-center gap-2"><Activity size={15} className="text-emerald-300" /><p className="text-xs font-bold text-emerald-100">Coverage & data availability</p></div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">The Free CricketData plan currently supplies verified innings totals for this match. Detailed batting cards, bowling figures and delivery commentary are not available through this account, so Krikbuzz will not estimate or invent them.</p>
              </div>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setSelectedProviderMatch(null)} className="rounded-lg border border-white/15 px-4 py-2.5 text-xs font-bold text-gray-300 hover:bg-white/5">Close details</button>
              </div>
            </section>
          </div>
        )}
        <TeamsDirectory />
        {!selectedProviderMatch && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-300/20 bg-[#101a27] p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-amber-300/10 p-3 text-amber-300"><Radio size={20} /></div>
            <div>
              <h3 className="font-bold">Wicket alerts</h3>
              <p className="mt-1 max-w-2xl text-xs text-gray-400">Get a browser notification when a wicket falls in this match, even when this tab is in the background.</p>
              {pushMessage && <p role="status" className="mt-2 text-xs text-amber-200">{pushMessage}</p>}
              {!pushSupported && <p className="mt-2 text-xs text-red-300">This browser does not support push notifications.</p>}
              {pushSupported && !pushConfigured && <p className="mt-2 text-xs text-yellow-200">Server push setup is still required before alerts can be enabled.</p>}
            </div>
          </div>
          <button type="button" onClick={toggleWicketAlerts} disabled={!pushSupported || !pushConfigured || !match || pushBusy} className="rounded-xl bg-amber-300 px-4 py-3 text-sm font-black text-[#15120a] transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50">
            {pushBusy ? 'Please wait...' : pushEnabled ? 'Turn off alerts' : 'Enable wicket alerts'}
          </button>
        </section>
        )}
        <section className="kb-dashboard-heading flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="mb-3 flex items-center gap-2 text-emerald-300/80">
              <Activity size={15} />
              <span className="text-[10px] font-bold uppercase tracking-[0.28em]">Krikbuzz sports network</span>
            </div>
            <p className="text-sm font-medium uppercase tracking-[0.2em] text-green-400">
              Cricket never stops
            </p>
            <h2 className="mt-1 text-3xl font-black sm:text-4xl">
              Live Match Centre
            </h2>
            <p className="mt-2 text-sm text-gray-400">
              Welcome back, {user.name}!
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#101a27] px-4 py-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                selectedProviderMatch ? 'bg-emerald-400' : connection === 'live' ? 'animate-pulse bg-green-400' : 'bg-yellow-400'
              }`}
            />
            <span className="text-sm font-semibold">
              {selectedProviderMatch ? 'EXTERNAL MATCH DATA' : connection === 'live' ? 'LIVE CONNECTION' : connection === 'connecting' ? 'CONNECTING' : 'RECONNECTING'}
            </span>
          </div>
        </section>

        {error && (
          <div className="rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        {!match ? (
          <section className="rounded-2xl border border-white/10 bg-[#101a27] p-10 text-center">
            <h3 className="text-xl font-bold">No matches available</h3>
            <p className="mt-2 text-gray-400">
              There are no matches in the database yet.
            </p>
          </section>
        ) : (
          <>
            {selectedProviderMatch ? (
            <section id="match-centre" className="kb-live-match scroll-mt-24 overflow-hidden rounded-[1.7rem] border border-emerald-300/30 bg-gradient-to-br from-[#0c2b20] to-[#101a27] shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4 sm:px-8">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">Selected provider match</p>
                  <h2 className="mt-1 text-lg font-black text-white sm:text-xl">{selectedProviderMatch.name}</h2>
                  <p className="mt-1 text-xs text-gray-400">{[selectedProviderMatch.matchType?.toUpperCase(), selectedProviderMatch.venue, selectedProviderMatch.date].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${selectedProviderMatch.matchEnded ? 'bg-white/10 text-gray-300' : selectedProviderMatch.matchStarted ? 'bg-emerald-300/15 text-emerald-200' : 'bg-amber-300/15 text-amber-200'}`}>{selectedProviderMatch.matchEnded ? 'Completed' : selectedProviderMatch.matchStarted ? 'Live' : 'Upcoming'}</span>
                  <button type="button" onClick={() => setSelectedProviderMatch(null)} className="rounded-lg border border-emerald-200/20 px-3 py-2 text-xs font-bold text-emerald-100 hover:bg-emerald-300/10">Back to demo match</button>
                </div>
              </div>
              <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-8">
                {selectedProviderMatch.score.length ? selectedProviderMatch.score.map((innings,index) => {
                  const inningsLabel = providerInningsLabel(innings, selectedProviderMatch, index);
                  const team = selectedProviderMatch.teamInfo.find(info => inningsLabel.toLowerCase().includes(info.name.toLowerCase()));
                  const runRate = providerRunRate(innings.r, innings.o);
                  return (
                    <article key={`selected-${selectedProviderMatch.id}-${index}`} className="rounded-2xl border border-emerald-200/15 bg-black/20 p-5">
                      <div className="flex items-center gap-3">
                        {team?.img ? <img src={team.img} alt="" className="h-9 w-9 rounded-full bg-white/10 object-contain" /> : <span className="text-3xl">{teamFlag(team?.name ?? inningsLabel)}</span>}
                        <div><p className="font-bold text-white">{team?.name ?? inningsLabel}</p><p className="text-[10px] uppercase tracking-wider text-emerald-200/60">Innings {index + 1}</p></div>
                      </div>
                      <p className="mt-5 text-5xl font-black tabular-nums text-white">{innings.r ?? '—'}<span className="text-emerald-300">/{innings.w ?? '—'}</span></p>
                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-xl bg-white/5 p-3"><p className="text-xs text-gray-400">Overs</p><p className="mt-1 text-lg font-bold text-white">{formatProviderOvers(innings.o)}</p></div>
                        <div className="rounded-xl bg-white/5 p-3"><p className="text-xs text-gray-400">Run rate</p><p className="mt-1 text-lg font-bold text-emerald-200">{runRate}</p></div>
                      </div>
                    </article>
                  );
                }) : <p className="rounded-xl border border-white/10 p-5 text-sm text-gray-400">The provider has not published innings scores for this match yet.</p>}
              </div>
              <div className="border-t border-white/10 px-5 py-3 text-xs text-gray-400 sm:px-8">This scoreboard and the details panel use the same selected provider match. Only fields returned by the Free API are displayed; unavailable player statistics are never filled with sample values.</div>
            </section>
          ) : (
            <section id="match-centre" className="kb-live-match scroll-mt-24 overflow-hidden rounded-[1.7rem] border border-white/10 bg-gradient-to-br from-[#142b2a] to-[#101a27] shadow-xl">
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-4 sm:px-8">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-green-400">
                    {match.name}
                  </p>
                  <p className="mt-1 text-xs text-gray-400">
                    Match ID: {match.id}
                  </p>
                </div>
                <span className="rounded-full bg-red-500/15 px-3 py-1 text-xs font-bold text-red-400">
                  {match.status.toUpperCase()}
                </span>
              </div>

              <div className="broadcast-visual relative isolate mx-4 mt-4 overflow-hidden rounded-xl sm:mx-6">
                <img
                  src="https://images.unsplash.com/photo-1531415074968-036ba1b575da?auto=format&fit=crop&w=1600&q=85"
                  alt="Cricket stadium under floodlights"
                  className="absolute inset-0 -z-20 h-full w-full object-cover"
                  loading="lazy"
                />
                <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#06140f]/95 via-[#071a16]/65 to-[#07131b]/35" />
                <div className="flex min-h-36 flex-col justify-end gap-2 p-5 sm:min-h-48 sm:p-7">
                  <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.24em] text-emerald-300">
                    <span className="live-dot" /> Match atmosphere
                  </div>
                  <p className="max-w-xl text-xl font-black leading-tight text-white sm:text-3xl">
                    Every ball. Every moment.
                  </p>
                  <p className="text-xs font-medium text-white/75 sm:text-sm">
                    Follow {match.teamA} vs {match.teamB} with live scores and ball-by-ball updates.
                  </p>
                </div>
              </div>

              <div className="kb-score-stage grid gap-8 p-6 sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:p-10">
                <div className="text-center sm:text-left">
                  <p className="text-xs font-bold uppercase tracking-widest text-gray-400">TEAM A</p>
                  <div className="mt-2 flex items-center justify-center gap-3 sm:justify-start">
                    <span className="text-4xl" role="img" aria-label={`${match.teamA} flag`}>{teamFlag(match.teamA)}</span>
                    <h3 className="text-3xl font-black sm:text-4xl">{match.teamA}</h3>
                  </div>
                  {match.battingTeam === match.teamA ? (
                    <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-xs font-bold text-emerald-200"><span aria-hidden="true">🏏</span> BATTING</p>
                  ) : match.battingTeam === match.teamB ? (
                    <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-sky-300/20 bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200"><span aria-hidden="true">🔴</span> BOWLING</p>
                  ) : <p className="mt-3 text-xs text-gray-500">Toss / innings not set</p>}
                </div>

                <div className="kb-score-core broadcast-score flex flex-col items-center justify-center text-center">
                  <div className="mb-2 flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-300">
                    <Radio size={13} className="animate-pulse" />
                    Live broadcast
                  </div>
                  <p className="text-xs font-bold uppercase tracking-widest text-gray-400">
                    {match.score.innings
                      ? `Innings ${match.score.innings}`
                      : 'Match score'}
                  </p>
                  <div className="flex items-center justify-center gap-2 sm:gap-4">
                    <CricketBall />
                    <div>
                      <p className="kb-score-number mt-1 text-5xl font-black tabular-nums tracking-tight sm:text-6xl">
                        {match.score.runs}
                        <span className="text-green-400">/{match.score.wickets}</span>
                      </p>
                      <p className="mt-2 text-sm font-medium text-gray-300">
                        {match.score.overs} overs
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-200/60">
                    DEMO MATCH · SIMULATOR FEED
                  </p>
                </div>

                <div className="text-center sm:text-right">
                  <p className="text-xs font-bold uppercase tracking-widest text-gray-400">TEAM B</p>
                  <div className="mt-2 flex items-center justify-center gap-3 sm:justify-end">
                    <h3 className="text-3xl font-black sm:text-4xl">{match.teamB}</h3>
                    <span className="text-4xl" role="img" aria-label={`${match.teamB} flag`}>{teamFlag(match.teamB)}</span>
                  </div>
                  {match.battingTeam === match.teamB ? (
                    <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-xs font-bold text-emerald-200"><span aria-hidden="true">🏏</span> BATTING</p>
                  ) : match.battingTeam === match.teamA ? (
                    <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-sky-300/20 bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200"><span aria-hidden="true">🔴</span> BOWLING</p>
                  ) : <p className="mt-3 text-xs text-gray-500">Toss / innings not set</p>}
                </div>
              </div>

              <div className="kb-score-stats grid grid-cols-2 gap-3 border-t border-white/10 bg-black/10 p-5 sm:grid-cols-4 sm:px-8">
                <div>
                  <p className="text-xs text-gray-400">Run Rate</p>
                  <p className="mt-1 text-xl font-bold">
                    {match.score.runRate.toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-400">Target</p>
                  <p className="mt-1 text-xl font-bold">
                    {match.score.target ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-400">Required Rate</p>
                  <p className="mt-1 text-xl font-bold">
                    {match.score.requiredRate?.toFixed(2) ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-400">Overs Limit</p>
                  <p className="mt-1 text-xl font-bold">
                    {match.score.maxOvers}
                  </p>
                </div>
              </div>
            </section>)}

            {selectedProviderMatch && (
              <section className="rounded-2xl border border-emerald-200/15 bg-emerald-950/25 p-5">
                <p className="text-xs font-black uppercase tracking-widest text-emerald-300">External match data</p>
                <p className="mt-2 text-sm leading-relaxed text-gray-300">The selected match is sourced from CricketData. Demo simulator commentary, predictions, chat and AI answers are paused here so information from the India vs Australia demo cannot be mistaken for this provider match.</p>
              </section>
            )}

            {!selectedProviderMatch && (
              <>
            {/* Broadcast insights: compact player cards and animated commentary timeline */}
            <section className="kb-insight-grid grid gap-4 xl:grid-cols-[0.82fr_1.5fr]">
              <div className="kb-player-panel relative overflow-hidden rounded-2xl border border-emerald-300/15 bg-gradient-to-br from-[#102b2b] via-[#101d2a] to-[#0b1723] p-5 sm:p-6">
                <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-emerald-400/10 blur-3xl" />
                <div className="relative flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300">Players in action</p>
                    <h3 className="mt-1 text-lg font-black text-white">At the crease</h3>
                  </div>
                  <span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-200">Live stats</span>
                </div>
                {balls[0] ? (
                  <div className="relative mt-5 space-y-3">
                    <div className="group flex items-center gap-3 rounded-xl border border-emerald-300/15 bg-black/20 p-3 transition duration-300 hover:-translate-y-1 hover:border-emerald-300/40 hover:bg-emerald-300/[0.06]">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-300/15 text-xl">🏏</div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[9px] font-black uppercase tracking-[0.18em] text-emerald-300">Batter</p>
                        <p className="mt-1 truncate text-base font-black text-white">{balls[0].batter}</p>
                        <p className="text-[11px] text-gray-400">Last delivery · {balls[0].runs} run(s)</p>
                      </div>
                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
                    </div>
                    <div className="group flex items-center gap-3 rounded-xl border border-sky-300/15 bg-black/20 p-3 transition duration-300 hover:-translate-y-1 hover:border-sky-300/40 hover:bg-sky-300/[0.06]">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-300/15 text-xl">🔴</div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[9px] font-black uppercase tracking-[0.18em] text-sky-300">Bowler</p>
                        <p className="mt-1 truncate text-base font-black text-white">{balls[0].bowler}</p>
                        <p className="text-[11px] text-gray-400">Latest recorded over · {balls[0].over + 1}</p>
                      </div>
                      <span className="h-2 w-2 animate-pulse rounded-full bg-sky-300" />
                    </div>
                    <p className="pt-1 text-[10px] leading-relaxed text-gray-500">Player names are based on recorded deliveries. Detailed batting and bowling figures appear when available in the score feed.</p>
                  </div>
                ) : (
                  <div className="relative mt-5 rounded-xl border border-dashed border-white/10 bg-black/15 p-5 text-sm text-gray-400">Player spotlight will activate when the first delivery arrives.</div>
                )}
              </div>

              <div className="kb-commentary-panel relative overflow-hidden rounded-2xl border border-sky-300/15 bg-gradient-to-br from-[#111f30] via-[#101b29] to-[#0b1723] p-5 sm:p-6">
                <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-sky-400/10 blur-3xl" />
                <div className="relative flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] text-sky-300">Ball-by-ball action</p>
                    <h3 className="mt-1 text-lg font-black text-white">The commentary feed</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => { if (voiceCommentary) { window.speechSynthesis?.cancel(); setVoiceCommentary(false); } else { lastSpokenSeq.current = null; setVoiceCommentary(true); } }} disabled={!('speechSynthesis' in window)} aria-pressed={voiceCommentary} className="flex items-center gap-1.5 rounded-full border border-sky-300/20 bg-sky-300/10 px-3 py-1.5 text-[10px] font-bold uppercase text-sky-200 transition hover:bg-sky-300/20 disabled:opacity-40">{voiceCommentary ? <Volume2 size={13}/> : <VolumeX size={13}/>} {voiceCommentary ? 'Voice on' : 'Voice off'}</button>
                    <span className="hidden items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500 sm:flex"><Clock3 size={13}/> Latest first</span>
                  </div>
                </div>
                {balls.length ? (
                  <div className="relative mt-5 space-y-2.5">
                    <div className="absolute bottom-5 left-[19px] top-5 w-px bg-gradient-to-b from-sky-300/60 via-sky-300/20 to-transparent" />
                    {balls.slice(0, 4).map((ball, index) => (
                      <article key={ball.seq} className="kb-delivery-item group relative flex gap-3 rounded-xl border border-white/[0.07] bg-black/20 p-3 transition duration-300 hover:translate-x-1 hover:border-sky-300/30 hover:bg-sky-300/[0.04]">
                        <div className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-black shadow-lg transition group-hover:scale-105 ${ball.wicket ? 'bg-red-500/20 text-red-300 ring-1 ring-red-400/30' : ball.runs >= 4 ? 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/20' : 'bg-slate-700/80 text-white ring-1 ring-white/10'}`}>{ball.wicket ? 'W' : ball.label}</div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[9px] font-black uppercase tracking-[0.16em] text-gray-500">
                            <span>INN {ball.innings}</span><span>·</span><span>{ball.over + 1}.{ball.ballInOver}</span>
                            {index === 0 && <span className="rounded-full bg-sky-300/10 px-2 py-0.5 text-sky-300">Latest</span>}
                            {ball.wicket && <span className="rounded-full bg-red-400/10 px-2 py-0.5 text-red-300">Wicket</span>}
                            {!ball.wicket && ball.runs >= 4 && <span className="rounded-full bg-emerald-300/10 px-2 py-0.5 text-emerald-300">Boundary</span>}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-gray-200 sm:text-sm">{ball.commentary ?? `${ball.batter} scored ${ball.runs} run(s).`}</p>
                          <p className="mt-1 text-[10px] text-gray-500">{ball.batter} vs {ball.bowler}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="relative mt-5 flex min-h-32 items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/15 p-5 text-center text-sm text-gray-400"><MessageSquareText size={18} className="mr-2 text-sky-300"/> Commentary will appear as deliveries arrive.</div>
                )}
              </div>
            </section>

            {/* Prediction section */}
            <section id="predictions" className="kb-feature-section kb-predictions scroll-mt-24 rounded-2xl border border-white/10 bg-[#101a27] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-green-400">
                    Fan challenge
                  </p>
                  <h3 className="mt-1 text-xl font-black">
                    Over Prediction
                  </h3>
                  <p className="mt-1 text-sm text-gray-400">
                    Predict how many runs will be scored in the next over.
                  </p>
                </div>

                <span className="rounded-full bg-green-400/10 px-3 py-2 text-xs font-bold text-green-400">
                  +10 exact • +3 adjacent
                </span>
              </div>

              {!canPredict ? (
                <div className="mt-5 rounded-xl bg-white/5 p-4 text-sm text-gray-400">
                  Predictions are currently unavailable. Wait for the next active over.
                </div>
              ) : (
                <>
                  <div className="mt-5 rounded-xl bg-white/5 p-4">
                    <p className="text-sm text-gray-400">
                      Prediction for
                    </p>
                    <p className="mt-1 text-lg font-bold">
                      Innings {predictionInnings} • Over {predictionOver + 1}
                    </p>
                  </div>

                  <div className="mt-5 grid grid-cols-3 gap-3">
                    {(['0-5', '6-10', '11+'] as PredictionBucket[]).map(
                      (bucket) => (
                        <button
                          key={bucket}
                          type="button"
                          disabled={!!prediction || predictionLoading}
                          onClick={() => setSelectedBucket(bucket)}
                          className={`rounded-xl border p-4 text-center text-lg font-black transition ${
                            selectedBucket === bucket
                              ? 'border-green-400 bg-green-400/20 text-green-300'
                              : 'border-white/10 bg-white/5 text-white hover:border-green-400/50'
                          } disabled:cursor-not-allowed disabled:opacity-80`}
                        >
                          {bucket}
                          {selectedBucket === bucket && (
                            <span className="mt-1 block text-xs font-medium">
                              Selected
                            </span>
                          )}
                        </button>
                      ),
                    )}
                  </div>

                  {prediction ? (
                    <div className="mt-5 rounded-xl border border-green-400/20 bg-green-400/10 p-4">
                      <p className="font-bold text-green-300">
                        <span aria-hidden="true">✓ </span>
                        Prediction submitted
                      </p>
                      <p className="mt-2 text-sm text-gray-300">
                        Your prediction: <strong>{prediction.bucket}</strong> runs
                      </p>
                      <p className="mt-1 text-sm text-gray-300">
                        Points earned:{' '}
                        <strong>{prediction.points ?? 'Pending'}</strong>
                      </p>
                      <p className="mt-2 text-xs text-gray-400">
                        Your prediction is locked for this over.
                      </p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={submitPrediction}
                      disabled={!selectedBucket || predictionLoading}
                      className="mt-5 w-full rounded-xl bg-green-500 px-5 py-3 font-bold text-[#07110d] transition hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {predictionLoading
                        ? 'Submitting...'
                        : 'Submit Prediction'}
                    </button>
                  )}
                </>
              )}

              {predictionMessage && (
                <p className="mt-3 text-sm text-green-400" role="status">
                  {predictionMessage}
                </p>
              )}

              {predictionError && (
                <p className="mt-3 text-sm text-red-400" role="alert">
                  {predictionError}
                </p>
              )}

              <div className="mt-6 border-t border-white/10 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-white">Your prediction history</h4>
                  <span className="text-xs text-gray-500">Latest 20 overs</span>
                </div>
                {predictionHistory.length === 0 ? (
                  <p className="mt-3 rounded-xl bg-white/5 p-4 text-sm text-gray-400">
                    Your submitted predictions and results will appear here.
                  </p>
                ) : (
                  <>
                    <div className="mt-3 space-y-2">
                      {predictionHistory.slice(0, showAllPredictionHistory ? predictionHistory.length : 3).map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/15 p-3">
                          <div>
                            <p className="text-sm font-semibold text-white">
                              Innings {item.innings} · Over {item.over + 1}
                            </p>
                            <p className="mt-1 text-xs text-gray-400">
                              Picked {item.bucket}
                              {item.actual_runs !== null ? ` · Actual ${item.actual_runs} runs (${item.actual_bucket})` : ' · Waiting for over to finish'}
                            </p>
                          </div>
                          <div className="text-right">
                            {item.points === null ? (
                              <span className="text-xs font-semibold text-amber-300">Pending</span>
                            ) : item.points === 10 ? (
                              <span className="text-sm font-bold text-emerald-300">Correct · +10 pts</span>
                            ) : item.points === 3 ? (
                              <span className="text-sm font-bold text-amber-300">Close · +3 pts</span>
                            ) : (
                              <span className="text-sm font-bold text-rose-300">Incorrect · 0 pts</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {predictionHistory.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setShowAllPredictionHistory((value) => !value)}
                        aria-expanded={showAllPredictionHistory}
                        className="mt-3 rounded-lg border border-emerald-300/25 bg-emerald-300/10 px-4 py-2 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-300/15"
                      >
                        {showAllPredictionHistory ? 'Show less' : `Show more (${predictionHistory.length - 3})`}
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>

            {/* Leaderboard */}
            <section id="leaderboard" className="kb-feature-section kb-leaderboard scroll-mt-24 rounded-2xl border border-white/10 bg-[#101a27] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-green-400">
                    Compete with fans
                  </p>
                  <h3 className="mt-1 text-xl font-black">
                    Prediction Leaderboard
                  </h3>
                </div>
                <span className="text-xs text-gray-400">
                  Updates every 10 seconds
                </span>
              </div>

              {leaderboardLoading ? (
                <p className="mt-5 text-sm text-gray-400">
                  Loading leaderboard...
                </p>
              ) : leaderboard.length === 0 ? (
                <p className="mt-5 rounded-xl bg-white/5 p-5 text-center text-sm text-gray-400">
                  No predictions yet. Be the first to join!
                </p>
              ) : (
                <div className="mt-5 overflow-x-auto">
                  <table className="w-full min-w-[450px] text-left text-sm">
                    <thead className="border-b border-white/10 text-xs uppercase text-gray-400">
                      <tr>
                        <th className="px-3 py-3">Rank</th>
                        <th className="px-3 py-3">Fan</th>
                        <th className="px-3 py-3">Points</th>
                        <th className="px-3 py-3">Predictions</th>
                        <th className="px-3 py-3">Exact</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.map((entry) => (
                        <tr
                          key={entry.user_id}
                          className={`border-b border-white/5 ${
                            entry.user_id === user.id
                              ? 'bg-green-400/10'
                              : ''
                          }`}
                        >
                          <td className="px-3 py-4 font-bold text-green-400">
                            #{entry.rank}
                          </td>
                          <td className="px-3 py-4 font-semibold">
                            {entry.name}
                            {entry.user_id === user.id && (
                              <span className="ml-2 text-xs text-green-400">
                                You
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-4 font-bold">
                            {entry.points}
                          </td>
                          <td className="px-3 py-4 text-gray-300">
                            {entry.predictions}
                          </td>
                          <td className="px-3 py-4 text-gray-300">
                            {entry.exact_predictions}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
              <section className="kb-match-details kb-live-panel kb-current-over rounded-2xl p-5 sm:p-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold">Current Over</h3>
                  <span className="text-sm text-gray-400">
                    {match.score.currentOver
                      ? `Over ${match.score.currentOver.over + 1}`
                      : 'Waiting for first ball'}
                  </span>
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  {match.score.currentOver?.balls.length ? (
                    match.score.currentOver.balls.map((ball, index) => (
                      <span
                        key={`${index}-${ball}`}
                        className={`flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-sm font-bold ${
                          ball === 'W'
                            ? 'bg-red-500 text-white'
                            : ball === '4' || ball === '6'
                              ? 'bg-green-500 text-white'
                              : 'bg-white/10 text-white'
                        }`}
                      >
                        {ball}
                      </span>
                    ))
                  ) : (
                    <p className="text-sm text-gray-400">
                      No balls bowled in this over yet.
                    </p>
                  )}
                </div>

                <div className="mt-6 rounded-xl bg-white/5 p-4">
                  <p className="text-sm text-gray-400">Runs in this over</p>
                  <p className="mt-1 text-3xl font-black text-green-400">
                    {match.score.currentOver?.runs ?? 0}
                  </p>
                </div>
              </section>

              <section className="kb-match-details kb-live-panel kb-ball-feed rounded-2xl p-5 sm:p-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold">Ball-by-Ball Feed</h3>
                  <span className="text-xs text-gray-400">
                    Latest first
                  </span>
                </div>

                <div className="mt-4 max-h-[380px] space-y-3 overflow-y-auto pr-1">
                  {balls.length ? (
                    balls.map((ball) => (
                      <article
                        key={ball.seq}
                        className="kb-ball-feed-item rounded-xl border border-white/5 bg-white/[0.03] p-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <span
                              className={`flex h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm font-black ${
                                ball.wicket
                                  ? 'bg-red-500 text-white'
                                  : ball.runs >= 4
                                    ? 'bg-green-500/20 text-green-400'
                                    : 'bg-white/10 text-white'
                              }`}
                            >
                              {ball.label}
                            </span>
                            <div>
                              <p className="text-sm font-semibold">
                                Over {ball.over + 1}.{ball.ballInOver}
                              </p>
                              <p className="text-xs text-gray-400">
                                {ball.batter} • {ball.bowler}
                              </p>
                            </div>
                          </div>
                          <span className="text-xs text-gray-500">
                            #{ball.seq}
                          </span>
                        </div>

                        <p className="mt-3 text-sm leading-relaxed text-gray-300">
                          {ball.commentary ??
                            `${ball.batter} scored ${ball.runs} run(s).`}
                        </p>
                      </article>
                    ))
                  ) : (
                    <div className="rounded-xl bg-white/5 p-6 text-center text-sm text-gray-400">
                      Waiting for the first ball...
                    </div>
                  )}
                </div>
              </section>
            </div>

            {/* AI innings summary: generated only from persisted delivery data */}
            <section id="ai-studio" className="kb-feature-section kb-ai-studio scroll-mt-24 rounded-2xl border border-emerald-200/10 bg-[#101a27] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300">AI match intelligence</p>
                  <h3 className="mt-1 text-xl font-black">Innings summary</h3>
                  <p className="mt-1 text-sm text-gray-400">A grounded recap and three key highlights from recorded deliveries.</p>
                </div>
                <button type="button" onClick={loadInningsSummary} disabled={summaryLoading || !match} className="kb-ai-action rounded-xl px-5 py-3 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50">
                  {summaryLoading ? 'Generating...' : inningsSummary ? 'Refresh summary' : 'Generate summary'}
                </button>
              </div>
              {inningsSummary && (
                <div aria-live="polite" className="mt-5 space-y-4">
                  <div className="kb-ai-summary-card rounded-xl border p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-200">{inningsSummary.battingTeam ?? 'Current innings'} {inningsSummary.score ? `· ${inningsSummary.score.runs}/${inningsSummary.score.wickets} (${inningsSummary.score.overs})` : ''}</p>
                    <p className="mt-2 text-sm leading-relaxed text-gray-100">{inningsSummary.summary}</p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    {inningsSummary.highlights.map((highlight, index) => (
                      <article key={index} className="kb-ai-highlight rounded-xl border p-4">
                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-300">Highlight {index + 1}</p>
                        <p className="mt-2 text-sm leading-relaxed text-gray-200">{highlight}</p>
                      </article>
                    ))}
                  </div>
                </div>
              )}
              {summaryError && <p role="alert" className="mt-3 text-sm text-red-300">{summaryError}</p>}
            </section>

            {/* Ask Match: answers grounded in stored match data */}
            <section className="kb-ask-match rounded-2xl border border-emerald-200/10 bg-[#101a27] p-5 sm:p-6">
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300">AI match intelligence</p>
              <h3 className="mt-1 text-xl font-black">Ask Match</h3>
              <p className="mt-1 text-sm text-gray-400">Ask about the current score and recent deliveries. Answers use recorded match data only.</p>
              <form onSubmit={submitAsk} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <label className="sr-only" htmlFor="ask-match-question">Ask a question about the match</label>
                <input id="ask-match-question" value={askQuestion} onChange={(event) => setAskQuestion(event.target.value)} maxLength={500} placeholder="e.g. Who bowled the latest over?" className="kb-ask-input min-w-0 flex-1 rounded-xl border px-4 py-3 text-sm outline-none" />
                <button type="submit" disabled={askLoading || askQuestion.trim().length < 3} className="kb-ai-action rounded-xl px-6 py-3 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50">{askLoading ? 'Thinking...' : 'Ask AI'}</button>
              </form>
              {askAnswer && <div aria-live="polite" className="kb-ai-answer mt-4 rounded-xl border p-4"><p className="text-xs font-bold uppercase tracking-wider text-emerald-200">Match answer</p><p className="mt-2 text-sm leading-relaxed text-gray-100">{askAnswer}</p></div>}
              {askError && <p role="alert" className="mt-3 text-sm text-red-300">{askError}</p>}
            </section>

            {/* Fan chat with AI moderation */}
            <section id="fan-chat" className="kb-feature-section kb-fan-chat scroll-mt-24 rounded-2xl border border-emerald-200/10 bg-[#101a27] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300">Community stand</p>
                  <h3 className="mt-1 text-xl font-black">Live Fan Chat</h3>
                  <p className="mt-1 text-sm text-gray-400">Messages are checked by AI moderation before they appear.</p>
                </div>
                <span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200">AI moderated</span>
              </div>

              <div aria-live="polite" aria-label="Live chat messages" className="mt-5 max-h-80 min-h-36 space-y-3 overflow-y-auto rounded-xl border border-white/5 bg-black/20 p-4">
                {chatMessages.length ? chatMessages.map((message) => (
                  <article key={message.id} className="rounded-lg border border-white/5 bg-white/[0.035] px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-bold text-emerald-300">{message.name}{message.userId === user.id ? ' · You' : ''}</p>
                      <time className="text-[10px] text-gray-500">{new Date(message.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                    </div>
                    <p className="mt-1 break-words text-sm text-gray-200">{message.text}</p>
                  </article>
                )) : (
                  <p className="py-8 text-center text-sm text-gray-500">No messages yet. Start the conversation!</p>
                )}
              </div>

              <form onSubmit={submitChat} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <label className="sr-only" htmlFor="fan-chat-message">Your message</label>
                <input id="fan-chat-message" value={chatText} onChange={(event) => setChatText(event.target.value)} maxLength={500} placeholder="Share your thoughts about the match..." className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-emerald-400" />
                <button type="submit" disabled={chatLoading || !chatText.trim()} className="rounded-xl bg-emerald-500 px-6 py-3 text-sm font-black text-[#04130d] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">{chatLoading ? 'Checking & sending...' : 'Send message'}</button>
              </form>
              {chatError && <p role="alert" className="mt-3 text-sm text-red-300">{chatError}</p>}
              <p className="mt-2 text-[11px] text-gray-500">Be respectful. Each fan can send up to 5 messages in 10 seconds. Reaching the limit pauses chat for 1 minute.</p>
            </section>
              </>
            )}
          </>
        )}

        <footer className="pb-4 text-center text-xs text-gray-500">
          Krikbuzz Live • Real-time cricket experience
        </footer>
      </main>
    </div>
  );
}

function AdminConsole({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [showMatchCentre, setShowMatchCentre] = useState(false);
  const [matchId, setMatchId] = useState('demo');
  const [status, setStatus] = useState('Checking match...');
  const [busy, setBusy] = useState(false);
  const [scoreBusy, setScoreBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [currentScore, setCurrentScore] = useState<{ game: number; innings: number; runs: number; wickets: number; overs: string; inningsComplete: boolean } | null>(null);
  const [batter, setBatter] = useState('');
  const [bowler, setBowler] = useState('');
  const [runsBat, setRunsBat] = useState(0);
  const [extras, setExtras] = useState(0);
  const [extraType, setExtraType] = useState('');
  const [wicket, setWicket] = useState(false);
  const [commentary, setCommentary] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function refreshScore() {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.message ?? data.error ?? 'Unable to load match.');
        if (!cancelled) {
          const score = data.match.score;
          setCurrentScore({
            game: score.game,
            innings: score.innings,
            runs: score.runs,
            wickets: score.wickets,
            overs: score.overs,
            inningsComplete: score.inningsComplete,
          });
          setStatus('Match data loaded');
        }
      } catch (e) {
        if (!cancelled) {
          setCurrentScore(null);
          setStatus('Match unavailable');
          setError(e instanceof Error ? e.message : 'Unable to load match.');
        }
      }
    }
    setError('');
    refreshScore();
    return () => { cancelled = true; };
  }, [matchId]);

  async function control(action: 'start' | 'stop' | 'reset') {
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await authFetch(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? data.error ?? 'Unable to control simulator');
      setStatus(data.status === 'running' ? 'Simulator running' : 'Simulator stopped');
      setNotice(action === 'reset' ? 'New demo game started.' : action === 'start' ? 'Live simulation started.' : 'Live simulation stopped.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  async function submitManualBall(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentScore || !batter.trim() || !bowler.trim()) {
      setError('Enter the batter and bowler before submitting.');
      return;
    }
    setScoreBusy(true); setNotice(''); setError('');
    try {
      const response = await authFetch(`/api/matches/${encodeURIComponent(matchId)}/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game: currentScore.game,
          innings: currentScore.innings,
          batter: batter.trim(),
          bowler: bowler.trim(),
          runsBat,
          extras,
          extraType: extraType || null,
          wicket,
          commentary: commentary.trim() || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          game_not_current: 'This is no longer the active game. Refresh the match details.',
          innings_not_current: 'This is no longer the active innings. Refresh the match details.',
          innings_complete: 'This innings is complete. Refresh the match details.',
          invalid_extras: 'Choose an extras type and enter a valid extras value.',
          invalid_extra_type: 'Select a valid extras type.',
        };
        throw new Error(messages[data.error] ?? data.message ?? data.error ?? 'Unable to record this ball.');
      }
      setNotice(`Ball #${data.ball.seq} recorded successfully. ${data.ball.label} added to the live score.`);
      setRunsBat(0); setExtras(0); setExtraType(''); setWicket(false); setCommentary('');
      const refresh = await fetch(`/api/matches/${encodeURIComponent(matchId)}`);
      if (refresh.ok) {
        const latest = await refresh.json();
        const score = latest.match.score;
        setCurrentScore({
          game: score.game,
          innings: score.innings,
          runs: score.runs,
          wickets: score.wickets,
          overs: score.overs,
          inningsComplete: score.inningsComplete,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Manual scoring failed.');
    } finally {
      setScoreBusy(false);
    }
  }

  if (showMatchCentre) return <Dashboard user={user} onLogout={onLogout} onAdmin={() => setShowMatchCentre(false)} />;

  return (
    <div className="broadcast-app min-h-screen text-white">
      <header className="sticky top-0 z-20 border-b border-emerald-300/15 bg-[#090d13]/95 px-5 py-4">
        <div className="w-full flex items-center justify-between gap-3">
          <div><p className="font-black"><span className="text-emerald-400">KRIK</span>BUZZ LIVE</p><p className="text-[10px] uppercase tracking-[.2em] text-gray-500">Pro scoring console</p></div>
          <div className="flex items-center gap-3"><span className="hidden text-sm text-gray-300 sm:block">{user.name} · Admin</span><button onClick={() => setShowMatchCentre(true)} className="rounded-lg border border-emerald-300/30 bg-emerald-300/10 px-3 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-300/20">Fan Match Centre</button><button onClick={onLogout} className="rounded-lg border border-red-400/30 px-3 py-2 text-sm text-red-300">Logout</button></div>
        </div>
      </header>
      <main className="admin-console kb-console w-full max-w-none space-y-5 px-4 py-7 sm:px-8 lg:px-10 2xl:px-14">
        <section className="kb-dashboard-heading"><p className="text-[10px] font-black uppercase tracking-[.25em] text-emerald-300">Match operations / control room</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">Pro Scoring Console</h1><p className="mt-1 text-sm text-gray-400">Manage the simulator or record deliveries manually. Manual scoring is admin-only.</p></section>
        {notice && <div role="status" className="rounded-xl border border-emerald-300/20 bg-emerald-300/10 p-3 text-sm text-emerald-200">{notice}</div>}
        {error && <div role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error}</div>}

        <section className="grid gap-5 xl:grid-cols-[1fr_1fr]">
          <div className="admin-panel kb-console-panel rounded-2xl border border-white/10 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">Live match control</p><h2 className="mt-1 text-xl font-black">Simulator operations</h2></div><label className="text-xs text-gray-400">Match ID<input value={matchId} onChange={e => setMatchId(e.target.value)} className="ml-2 w-24 rounded-lg border border-white/10 bg-black/30 px-2 py-2 text-white" /></label></div>
            <div className="mt-5 rounded-xl border border-white/10 bg-black/20 p-4"><p className="text-xs font-bold uppercase tracking-widest text-gray-400">Simulator status</p><p className="mt-2 text-lg font-black">{status}</p><p className="mt-1 text-xs text-gray-500">Manual scoring automatically stops the demo simulator before recording.</p></div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <button disabled={busy || !matchId.trim()} onClick={() => control('start')} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-3 text-sm font-bold text-[#04130d] disabled:opacity-50"><Play size={17}/> Start</button>
              <button disabled={busy || !matchId.trim()} onClick={() => control('stop')} className="flex items-center justify-center gap-2 rounded-xl border border-amber-300/20 bg-amber-300/10 px-3 py-3 text-sm font-bold text-amber-200 disabled:opacity-50"><Pause size={17}/> Pause</button>
              <button disabled={busy || !matchId.trim()} onClick={() => control('reset')} className="flex items-center justify-center gap-2 rounded-xl border border-red-300/20 bg-red-300/10 px-3 py-3 text-sm font-bold text-red-200 disabled:opacity-50"><RotateCcw size={17}/> Reset game</button>
            </div>
          </div>

          <div className="admin-panel kb-console-panel rounded-2xl border border-emerald-300/20 p-5">
            <div className="flex items-center gap-2 text-emerald-300"><Gauge size={18}/><h2 className="font-bold">Current innings</h2></div>
            {currentScore ? <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-black/20 p-3"><p className="text-xs text-gray-400">Game</p><p className="mt-1 text-xl font-black">{currentScore.game}</p></div>
              <div className="rounded-xl bg-black/20 p-3"><p className="text-xs text-gray-400">Innings</p><p className="mt-1 text-xl font-black">{currentScore.innings}</p></div>
              <div className="rounded-xl bg-black/20 p-3"><p className="text-xs text-gray-400">Score</p><p className="mt-1 text-xl font-black">{currentScore.runs}/{currentScore.wickets}</p></div>
              <div className="rounded-xl bg-black/20 p-3"><p className="text-xs text-gray-400">Overs</p><p className="mt-1 text-xl font-black">{currentScore.overs}</p></div>
            </div> : <p className="mt-4 text-sm text-gray-400">Loading match score or match not found...</p>}
            {currentScore?.inningsComplete && <p className="mt-3 text-sm text-amber-300">This innings is complete. Wait for the next innings or game.</p>}
          </div>
        </section>

        <section className="admin-panel kb-console-panel rounded-2xl border border-white/10 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">Live scoring desk</p><h2 className="mt-1 text-2xl font-black">Record a delivery</h2><p className="mt-1 text-sm text-gray-400">The saved ball is broadcast to connected fans and updates the scoreboard.</p></div><span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-xs font-bold text-emerald-200">ADMIN ONLY</span></div>
          <form onSubmit={submitManualBall} className="mt-6 grid gap-4 lg:grid-cols-2">
            <label className="text-sm text-gray-300">Batter<input required value={batter} onChange={e => setBatter(e.target.value)} placeholder="e.g. Virat Kohli" className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-white outline-none focus:border-emerald-400" /></label>
            <label className="text-sm text-gray-300">Bowler<input required value={bowler} onChange={e => setBowler(e.target.value)} placeholder="e.g. Pat Cummins" className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-white outline-none focus:border-emerald-400" /></label>
            <div><p className="text-sm text-gray-300">Runs off the bat</p><div className="mt-2 grid grid-cols-7 gap-2">{[0,1,2,3,4,5,6].map(value => <button key={value} type="button" aria-pressed={runsBat === value} onClick={() => setRunsBat(value)} className={`rounded-lg border py-3 font-black transition ${runsBat === value ? 'border-emerald-400 bg-emerald-400 text-[#07110d]' : 'border-white/10 bg-black/20 text-white hover:border-emerald-300/50'}`}>{value}</button>)}</div></div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm text-gray-300">Extras<input type="number" min="0" max="7" value={extras} onChange={e => setExtras(Math.max(0, Math.min(7, Number(e.target.value))))} className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-white" /></label>
              <label className="text-sm text-gray-300">Extras type<select value={extraType} onChange={e => setExtraType(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#111b27] px-3 py-3 text-white"><option value="">None</option><option value="wide">Wide</option><option value="noball">No ball</option><option value="bye">Bye</option><option value="legbye">Leg bye</option></select></label>
            </div>
            <label className="flex items-center gap-3 rounded-xl border border-red-300/20 bg-red-400/5 p-4 text-sm font-semibold text-red-200 lg:col-span-2"><input type="checkbox" checked={wicket} onChange={e => setWicket(e.target.checked)} className="h-4 w-4 accent-red-500" /> Wicket on this delivery</label>
            <label className="text-sm text-gray-300 lg:col-span-2">Ball commentary (optional)<input value={commentary} onChange={e => setCommentary(e.target.value)} maxLength={500} placeholder="Describe the delivery..." className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-white" /></label>
            <div className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2"><p className="text-xs text-gray-500">Game {currentScore?.game ?? '—'} · Innings {currentScore?.innings ?? '—'} · Current score {currentScore ? `${currentScore.runs}/${currentScore.wickets} (${currentScore.overs})` : '—'}</p><button type="submit" disabled={scoreBusy || !currentScore || currentScore.inningsComplete} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-[#04130d] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">{scoreBusy ? 'Recording ball...' : 'Record ball & update live score'}</button></div>
          </form>
          <p className="mt-4 text-xs text-gray-500">Cricket note: wides and no-balls require at least one extra; byes and leg-byes cannot include batter runs. The backend validates these rules.</p>
        </section>

        <section className="grid gap-4 md:grid-cols-3"><div className="admin-tile rounded-2xl border border-white/10 p-5"><ChartNoAxesColumn className="text-emerald-300"/><p className="mt-3 font-bold">Live feed</p><p className="mt-1 text-xs text-gray-400">Sequence-numbered deliveries.</p></div><div className="admin-tile rounded-2xl border border-white/10 p-5"><ShieldCheck className="text-emerald-300"/><p className="mt-3 font-bold">Role protection</p><p className="mt-1 text-xs text-gray-400">Admin-only manual and simulator controls.</p></div><div className="admin-tile rounded-2xl border border-white/10 p-5"><Activity className="text-emerald-300"/><p className="mt-3 font-bold">Broadcast centre</p><p className="mt-1 text-xs text-gray-400">Live score, predictions and voice commentary.</p></div></section>
      </main>
    </div>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<'home' | 'login' | 'signup'>('home');
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    getCurrentUser()
      .then(setUser)
      .catch(() => logout())
      .finally(() => setChecking(false));
  }, []);

  function handleLogout() {
    logout();
    setUser(null);
    setPage('home');
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#080d16] text-green-400">
        Checking your session...
      </div>
    );
  }

  if (user) {
    return user.role === 'admin' ? <AdminConsole user={user} onLogout={handleLogout} /> : <Dashboard user={user} onLogout={handleLogout} />;
  }

  if (page === 'home') {
    return <HomePage onLogin={() => setPage('login')} onSignup={() => setPage('signup')} />;
  }

  if (page === 'signup') {
    return (
      <Signup
        onSignup={() => getCurrentUser().then(setUser)}
        onLogin={() => setPage('login')}
      />
    );
  }

  return (
    <Login
      onLogin={() => getCurrentUser().then(setUser)}
      onSignup={() => setPage('signup')}
    />
  );
}

export default App;
