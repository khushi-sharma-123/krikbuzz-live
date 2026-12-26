import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { apiUrl } from '../services/api';
import { Activity, ArrowRight, ArrowUpRight, AudioLines, Bot, CalendarDays, ChevronRight, CircleDot, Menu, MessageCircle, Radio, ShieldCheck, Sparkles, Target, Trophy, X } from 'lucide-react';

type ProviderMatch = {
  id: string;
  name: string;
  matchType?: string | null;
  status?: string;
  venue?: string | null;
  date?: string | null;
  teams?: string[];
  score?: { r?: number; w?: number; o?: number; inning?: string }[];
  matchStarted?: boolean;
  matchEnded?: boolean;
};

type Props = { onLogin: () => void; onSignup: () => void };

const rise = {
  hidden: { opacity: 0, y: 28 },
  visible: { opacity: 1, y: 0, transition: { duration: .65, ease: [0.22, 1, 0.36, 1] as const } },
};

function flag(name: string) {
  const key = name.toLowerCase().replace(/[^a-z]/g, '');
  const flags: Record<string, string> = {
    india: '🇮🇳', australia: '🇦🇺', england: '🏴', pakistan: '🇵🇰', newzealand: '🇳🇿',
    southafrica: '🇿🇦', srilanka: '🇱🇰', bangladesh: '🇧🇩', afghanistan: '🇦🇫',
    westindies: '🏏', ireland: '🇮🇪', zimbabwe: '🇿🇼', nepal: '🇳🇵',
  };
  return flags[key] ?? '🏏';
}

export default function HomePage({ onLogin, onSignup }: Props) {
  const [matches, setMatches] = useState<ProviderMatch[]>([]);
  const [matchLoading, setMatchLoading] = useState(true);
  const [mobileMenu, setMobileMenu] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(apiUrl('/api/cricket/matches'))
      .then(async response => {
        if (!response.ok) throw new Error('Match feed unavailable');
        return response.json();
      })
      .then(data => { if (active) setMatches(Array.isArray(data.matches) ? data.matches : []); })
      .catch(() => { if (active) setMatches([]); })
      .finally(() => { if (active) setMatchLoading(false); });
    return () => { active = false; };
  }, []);

  const liveMatches = matches.filter(match => match.matchStarted && !match.matchEnded).slice(0, 3);
  const upcomingMatches = matches.filter(match => !match.matchStarted && !match.matchEnded).slice(0, 3);
  const recentMatches = matches.filter(match => match.matchEnded).slice(0, 3);
  const featured = liveMatches.length ? liveMatches : upcomingMatches.length ? upcomingMatches : recentMatches;

  return (
    <div className="kb-home min-h-screen overflow-hidden bg-[#06130d] text-white">
      <div className="kb-home-glow" aria-hidden="true" />
      <header className="kb-home-header sticky top-0 z-50 border-b border-emerald-100/10">
        <div className="mx-auto flex h-[76px] max-w-[1440px] items-center justify-between px-5 sm:px-8 xl:px-12">
          <a href="#home" className="flex items-center gap-3" aria-label="Krikbuzz Live home">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-emerald-300 to-green-600 text-[#062015] shadow-[0_0_30px_rgba(16,185,129,.28)]"><Activity size={21}/></span>
            <span className="text-xl font-black tracking-[-.06em]">KRIK<span className="text-emerald-300">BUZZ</span> LIVE</span>
          </a>
          <nav className="hidden items-center gap-8 lg:flex" aria-label="Main navigation">
            <a className="kb-home-nav" href="#matches">Matches</a>
            <a className="kb-home-nav" href="#experience">Experience</a>
            <a className="kb-home-nav" href="#features">Features</a>
            <a className="kb-home-nav" href="#about">About</a>
          </nav>
          <div className="hidden items-center gap-3 lg:flex">
            <button onClick={onLogin} className="rounded-full px-5 py-2.5 text-sm font-bold text-emerald-50 transition hover:bg-white/5">Log in</button>
            <button onClick={onSignup} className="kb-home-cta rounded-full px-5 py-2.5 text-sm font-black">Join the action <ArrowUpRight size={15} className="ml-1 inline"/></button>
          </div>
          <button className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 lg:hidden" onClick={() => setMobileMenu(v => !v)} aria-label="Toggle navigation">{mobileMenu ? <X/> : <Menu/>}</button>
        </div>
        {mobileMenu && <nav className="grid gap-1 border-t border-white/10 bg-[#071a12] px-5 py-4 lg:hidden">{[['Matches','#matches'],['Experience','#experience'],['Features','#features'],['About','#about']].map(([label,href]) => <a key={href} href={href} onClick={() => setMobileMenu(false)} className="rounded-lg px-3 py-3 text-sm text-emerald-50">{label}</a>)}<button onClick={onLogin} className="mt-2 rounded-lg border border-emerald-300/20 px-3 py-3 text-left text-sm">Log in</button><button onClick={onSignup} className="kb-home-cta rounded-lg px-3 py-3 text-left text-sm font-bold">Create your account</button></nav>}
      </header>

      <main>
        <section id="home" className="kb-home-hero relative mx-auto flex min-h-[680px] max-w-[1440px] items-center px-5 py-20 sm:px-8 lg:min-h-[760px] xl:px-12">
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="kb-orb kb-orb-one"/><div className="kb-orb kb-orb-two"/>
            <div className="kb-hero-grid"/>
          </div>
          <div className="relative z-10 grid w-full items-center gap-14 lg:grid-cols-[1.05fr_.95fr]">
            <motion.div initial="hidden" animate="visible" variants={rise} className="max-w-[720px]">
              <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/[.07] px-4 py-2 text-[10px] font-black uppercase tracking-[.22em] text-emerald-200"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400"/> The game. The data. The fans.</div>
              <h1 className="text-[clamp(3.5rem,8vw,7.2rem)] font-black leading-[.91] tracking-[-.075em]">Cricket is more than a <span className="kb-gradient-text">game.</span><br/><span className="text-white/90">It’s a live</span> feeling.</h1>
              <p className="mt-8 max-w-[570px] text-base leading-8 text-emerald-50/65 sm:text-lg">Every run. Every wicket. Every prediction. Follow the action, explore the numbers and be part of the conversation with Krikbuzz Live.</p>
              <div className="mt-9 flex flex-wrap gap-3">
                <button onClick={onSignup} className="kb-home-cta rounded-full px-7 py-4 text-sm font-black shadow-[0_12px_40px_rgba(16,185,129,.2)]">Get in the game <ArrowRight className="ml-2 inline" size={17}/></button>
                <a href="#matches" className="rounded-full border border-white/15 bg-white/[.04] px-7 py-4 text-sm font-bold text-white transition hover:border-emerald-200/40 hover:bg-emerald-300/10">Explore matches <ChevronRight className="ml-1 inline" size={16}/></a>
              </div>
              <div className="mt-12 flex flex-wrap gap-x-8 gap-y-4 border-t border-white/10 pt-7">
                <div><p className="text-2xl font-black text-white">LIVE</p><p className="mt-1 text-[10px] uppercase tracking-[.18em] text-emerald-100/45">Match centre</p></div>
                <div><p className="text-2xl font-black text-white">AI</p><p className="mt-1 text-[10px] uppercase tracking-[.18em] text-emerald-100/45">Match insights</p></div>
                <div><p className="text-2xl font-black text-white">FAN</p><p className="mt-1 text-[10px] uppercase tracking-[.18em] text-emerald-100/45">Community</p></div>
              </div>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 35, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .85, delay: .12 }} className="relative mx-auto w-full max-w-[590px]">
              <div className="kb-hero-image relative aspect-[.95] overflow-hidden rounded-[32px] border border-emerald-200/20 shadow-[0_35px_100px_rgba(0,0,0,.5)]">
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(3,16,10,.02)_5%,rgba(3,16,10,.25)_42%,#06130d_100%)]"/>
                <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_55%_35%,rgba(16,185,129,.12),transparent_55%)]"/>
                <div className="absolute left-6 top-6 flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-3 py-2 text-[10px] font-bold uppercase tracking-widest backdrop-blur-xl"><Radio size={13} className="text-emerald-300"/> Cricket, in motion</div>
                <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-8">
                  <p className="text-[10px] font-black uppercase tracking-[.25em] text-emerald-300">A new way to follow the game</p>
                  <h2 className="mt-3 text-3xl font-black leading-tight tracking-tight sm:text-4xl">Feel every<br/>moment.</h2>
                  <div className="mt-6 flex items-center justify-between border-t border-white/15 pt-4"><span className="text-xs text-white/65">Powered by live data & fan energy</span><span className="grid h-10 w-10 place-items-center rounded-full bg-emerald-300 text-[#062015]"><ArrowUpRight size={19}/></span></div>
                </div>
              </div>
              <motion.div animate={{ y: [0,-9,0] }} transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }} className="absolute -left-5 top-[25%] hidden rounded-2xl border border-emerald-200/20 bg-[#0a2117]/90 p-4 shadow-2xl backdrop-blur-xl sm:block">
                <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-emerald-300"><CircleDot size={12}/> Match pulse</div><p className="mt-2 text-lg font-black">Ball by ball</p><p className="text-[10px] text-white/45">Follow every delivery</p>
              </motion.div>
              <motion.div animate={{ y: [0,8,0] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }} className="absolute -right-4 bottom-[22%] hidden rounded-2xl border border-lime-200/20 bg-[#102719]/95 p-4 shadow-2xl backdrop-blur-xl sm:block">
                <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-lime-300"><Sparkles size={12}/> AI insights</div><p className="mt-2 text-lg font-black">Beyond the score</p><p className="text-[10px] text-white/45">Context you can trust</p>
              </motion.div>
            </motion.div>
          </div>
          <a href="#matches" className="absolute bottom-7 left-1/2 hidden -translate-x-1/2 items-center gap-2 text-[9px] font-bold uppercase tracking-[.25em] text-emerald-100/45 md:flex">Scroll to explore <span className="h-8 w-px bg-gradient-to-b from-emerald-300 to-transparent"/></a>
        </section>

        <section id="matches" className="mx-auto max-w-[1440px] scroll-mt-24 px-5 py-20 sm:px-8 xl:px-12">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true, amount: .2 }} variants={rise} className="mb-9 flex flex-wrap items-end justify-between gap-5">
            <div><p className="kb-eyebrow">The scoreboard</p><h2 className="mt-3 text-4xl font-black tracking-[-.055em] sm:text-5xl">Cricket, <span className="kb-gradient-text">right now.</span></h2><p className="mt-3 max-w-xl text-sm leading-7 text-white/55">Live action, upcoming fixtures and recent results from the connected cricket feed.</p></div>
            <button onClick={onLogin} className="rounded-full border border-emerald-300/25 px-5 py-3 text-xs font-bold text-emerald-100 transition hover:bg-emerald-300/10">Open match centre <ArrowUpRight className="ml-1 inline" size={14}/></button>
          </motion.div>
          {matchLoading ? <div className="grid gap-4 md:grid-cols-3">{[1,2,3].map(n => <div key={n} className="h-52 animate-pulse rounded-3xl border border-white/10 bg-white/[.04]"/>)}</div> : featured.length ? <div className="grid gap-4 lg:grid-cols-3">{featured.map((match,index) => <motion.article key={match.id} initial="hidden" whileInView="visible" viewport={{ once:true }} variants={rise} transition={{ delay:index*.08 }} className="kb-match-card group rounded-3xl border border-emerald-100/10 bg-[#0b1d15]/85 p-5 backdrop-blur-xl">
            <div className="flex items-center justify-between gap-3"><span className="text-[9px] font-black uppercase tracking-[.2em] text-emerald-200/55">{match.matchType ?? 'Cricket'} · {match.date ?? 'Schedule'}</span><span className={`rounded-full px-3 py-1 text-[9px] font-black uppercase tracking-widest ${match.matchStarted && !match.matchEnded ? 'bg-red-400/15 text-red-300' : match.matchEnded ? 'bg-white/10 text-white/55' : 'bg-emerald-300/10 text-emerald-200'}`}>{match.matchStarted && !match.matchEnded ? 'Live' : match.matchEnded ? 'Completed' : 'Upcoming'}</span></div>
            <h3 className="mt-4 min-h-12 text-sm font-extrabold leading-6 text-white">{match.name}</h3>
            <div className="my-5 space-y-3">{(match.score ?? []).slice(0,2).map((score,i) => <div key={i} className="flex items-center justify-between rounded-xl bg-white/[.045] px-3 py-3"><span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-white/75"><span className="text-lg">{flag(score.inning?.split(' Inning')[0] ?? match.teams?.[i] ?? '')}</span><span className="truncate">{score.inning ?? match.teams?.[i] ?? 'Innings'}</span></span><strong className="shrink-0 text-sm tabular-nums">{score.r ?? 0}/{score.w ?? 0} <span className="text-[10px] font-medium text-white/40">({score.o ?? 0} ov)</span></strong></div>)}</div>
            <p className="min-h-8 text-xs leading-5 text-emerald-100/55">{match.status || match.venue || 'Match details available in the match centre'}</p>
            <button onClick={onLogin} className="mt-4 flex w-full items-center justify-between border-t border-white/10 pt-4 text-xs font-bold text-emerald-200 transition group-hover:text-emerald-100">Follow this match <ArrowUpRight size={15}/></button>
          </motion.article>)}</div> : <div className="rounded-3xl border border-dashed border-emerald-100/15 bg-emerald-100/[.025] px-6 py-12 text-center"><CalendarDays className="mx-auto text-emerald-300" size={28}/><h3 className="mt-4 text-lg font-bold">No live fixtures in the feed right now</h3><p className="mt-2 text-sm text-white/45">Check back for upcoming matches and recent results, or open the match centre to follow the demo simulator.</p><button onClick={onLogin} className="kb-home-cta mt-6 rounded-full px-6 py-3 text-xs font-black">Open match centre <ArrowRight className="ml-2 inline" size={14}/></button></div>}
        </section>

        <section id="experience" className="relative overflow-hidden border-y border-emerald-100/10 bg-[#0a1b13]/75 py-24">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_50%,rgba(16,185,129,.12),transparent_65%)]"/>
          <div className="relative mx-auto grid max-w-[1440px] items-center gap-12 px-5 sm:px-8 lg:grid-cols-[.9fr_1.1fr] xl:px-12">
            <motion.div initial="hidden" whileInView="visible" viewport={{ once:true }} variants={rise}><p className="kb-eyebrow">More than a scorecard</p><h2 className="mt-4 text-4xl font-black leading-[1.04] tracking-[-.06em] sm:text-6xl">Every delivery has a <span className="kb-gradient-text">story.</span></h2><p className="mt-5 max-w-lg text-sm leading-8 text-white/55">Stay close to the action with a live match centre built around the moments that make cricket unforgettable.</p><button onClick={onSignup} className="kb-home-cta mt-8 rounded-full px-6 py-3.5 text-sm font-black">Become part of it <ArrowRight className="ml-2 inline" size={16}/></button></motion.div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[{icon:Radio,title:'Live match centre',desc:'Real-time score updates, sequence-aware ball feed and match context.'},{icon:Target,title:'Fan predictions',desc:'Call the next-over runs, earn points and climb the leaderboard.'},{icon:Bot,title:'AI match studio',desc:'Ask grounded questions and get factual innings insights.'},{icon:MessageCircle,title:'Fan zone',desc:'Join match conversations with moderation and live chat.'}].map((item,index) => <motion.div key={item.title} initial="hidden" whileInView="visible" viewport={{ once:true }} variants={rise} transition={{delay:index*.07}} className="kb-feature-tile rounded-2xl border border-emerald-100/10 bg-[#0a2117]/80 p-5"><span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-300/10 text-emerald-300"><item.icon size={20}/></span><h3 className="mt-5 text-base font-extrabold">{item.title}</h3><p className="mt-2 text-xs leading-6 text-white/48">{item.desc}</p><div className="mt-5 h-px w-full bg-gradient-to-r from-emerald-300/35 to-transparent"/></motion.div>)}
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-[1440px] px-5 py-24 sm:px-8 xl:px-12">
          <div className="grid gap-12 lg:grid-cols-[.8fr_1.2fr]">
            <div><p className="kb-eyebrow">Built for every fan</p><h2 className="mt-4 text-4xl font-black tracking-[-.06em] sm:text-5xl">Your cricket world. <span className="kb-gradient-text">One place.</span></h2><p className="mt-5 max-w-md text-sm leading-7 text-white/55">From the first ball to the final result, follow the match your way.</p></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/[.035] p-5"><Trophy className="text-emerald-300"/><h3 className="mt-4 font-bold">Compete with fans</h3><p className="mt-2 text-xs leading-6 text-white/50">Prediction points, accuracy and leaderboard standings.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[.035] p-5"><AudioLines className="text-emerald-300"/><h3 className="mt-4 font-bold">Listen to the action</h3><p className="mt-2 text-xs leading-6 text-white/50">Optional spoken commentary and accessible updates.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[.035] p-5"><ShieldCheck className="text-emerald-300"/><h3 className="mt-4 font-bold">A safer fan space</h3><p className="mt-2 text-xs leading-6 text-white/50">Moderated conversations and protected match controls.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[.035] p-5"><Sparkles className="text-emerald-300"/><h3 className="mt-4 font-bold">AI with match context</h3><p className="mt-2 text-xs leading-6 text-white/50">Insights grounded in recorded match data, not made-up stats.</p></div>
            </div>
          </div>
        </section>

        <section id="about" className="mx-auto max-w-[1440px] px-5 pb-24 sm:px-8 xl:px-12">
          <div className="kb-home-bottom relative overflow-hidden rounded-[30px] border border-emerald-200/15 px-6 py-14 text-center sm:px-12 sm:py-20">
            <div className="relative z-10 mx-auto max-w-3xl"><p className="kb-eyebrow justify-center">The next ball is yours</p><h2 className="mt-4 text-4xl font-black tracking-[-.06em] sm:text-6xl">Don’t just watch cricket. <span className="kb-gradient-text">Live it.</span></h2><p className="mx-auto mt-5 max-w-xl text-sm leading-7 text-white/60">Create your free fan account and step into the Krikbuzz Live match centre.</p><button onClick={onSignup} className="kb-home-cta mt-8 rounded-full px-8 py-4 text-sm font-black">Join Krikbuzz Live <ArrowRight className="ml-2 inline" size={16}/></button></div>
          </div>
        </section>
      </main>

      <footer className="border-t border-emerald-100/10 bg-[#04100b]/90">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-5 py-9 sm:px-8 md:flex-row md:items-center md:justify-between xl:px-12">
          <div><div className="text-lg font-black tracking-[-.05em]">KRIK<span className="text-emerald-300">BUZZ</span> LIVE</div><p className="mt-1 text-xs text-white/40">Cricket never stops. Neither do the fans.</p></div>
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs text-white/50"><a href="#matches" className="hover:text-emerald-200">Matches</a><a href="#experience" className="hover:text-emerald-200">Experience</a><a href="#features" className="hover:text-emerald-200">Features</a><button onClick={onLogin} className="hover:text-emerald-200">Fan login</button></div>
          <p className="text-[10px] text-white/30">© {new Date().getFullYear()} Krikbuzz Live</p>
        </div>
      </footer>
    </div>
  );
}
