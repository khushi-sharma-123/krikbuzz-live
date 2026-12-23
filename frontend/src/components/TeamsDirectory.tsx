import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, Users, Shield, UserRound } from 'lucide-react';

type Player = { name: string; role: string; batting: string; bowling: string };
type Team = { name: string; code: string; flag: string; players: Player[] };

const teams: Team[] = [
  { name: 'Afghanistan', code: 'af', flag: 'AFG', players: [
    { name: 'Rashid Khan', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Leg-break' },
    { name: 'Rahmanullah Gurbaz', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Ibrahim Zadran', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm medium' },
    { name: 'Mohammad Nabi', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Fazalhaq Farooqi', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast-medium' },
  ]},
  { name: 'Australia', code: 'au', flag: 'AUS', players: [
    { name: 'Pat Cummins', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
    { name: 'Steve Smith', role: 'Batter', batting: 'Right-hand bat', bowling: 'Leg-break' },
    { name: 'Travis Head', role: 'Batter', batting: 'Left-hand bat', bowling: 'Off-break' },
    { name: 'Mitchell Starc', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast' },
    { name: 'Glenn Maxwell', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Off-break' },
  ]},
  { name: 'Bangladesh', code: 'bd', flag: 'BAN', players: [
    { name: 'Shakib Al Hasan', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Slow left-arm orthodox' },
    { name: 'Litton Das', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Mushfiqur Rahim', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Mustafizur Rahman', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast-medium' },
    { name: 'Mehidy Hasan Miraz', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Off-break' },
  ]},
  { name: 'England', code: 'gb-eng', flag: 'ENG', players: [
    { name: 'Jos Buttler', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Joe Root', role: 'Batter', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Ben Stokes', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Right-arm fast-medium' },
    { name: 'Harry Brook', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm medium' },
    { name: 'Jofra Archer', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
  ]},
  { name: 'India', code: 'in', flag: 'IND', players: [
    { name: 'Rohit Sharma', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm off-break' },
    { name: 'Virat Kohli', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm medium' },
    { name: 'Jasprit Bumrah', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
    { name: 'Ravindra Jadeja', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Slow left-arm orthodox' },
    { name: 'KL Rahul', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
  ]},
  { name: 'Ireland', code: 'ie', flag: 'IRE', players: [
    { name: 'Paul Stirling', role: 'Batter', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Harry Tector', role: 'Batter', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Lorcan Tucker', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Mark Adair', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Right-arm fast-medium' },
    { name: 'Josh Little', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast' },
  ]},
  { name: 'New Zealand', code: 'nz', flag: 'NZL', players: [
    { name: 'Kane Williamson', role: 'Batter', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Devon Conway', role: 'Wicketkeeper batter', batting: 'Left-hand bat', bowling: '—' },
    { name: 'Daryl Mitchell', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Right-arm medium' },
    { name: 'Mitchell Santner', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Slow left-arm orthodox' },
    { name: 'Trent Boult', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast' },
  ]},
  { name: 'Pakistan', code: 'pk', flag: 'PAK', players: [
    { name: 'Babar Azam', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm off-break' },
    { name: 'Mohammad Rizwan', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Shaheen Afridi', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast' },
    { name: 'Naseem Shah', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
    { name: 'Shadab Khan', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Leg-break' },
  ]},
  { name: 'South Africa', code: 'za', flag: 'RSA', players: [
    { name: 'Aiden Markram', role: 'Batter', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Quinton de Kock', role: 'Wicketkeeper batter', batting: 'Left-hand bat', bowling: '—' },
    { name: 'David Miller', role: 'Batter', batting: 'Left-hand bat', bowling: '—' },
    { name: 'Kagiso Rabada', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Right-arm fast' },
    { name: 'Marco Jansen', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Left-arm fast-medium' },
  ]},
  { name: 'Sri Lanka', code: 'lk', flag: 'SRI', players: [
    { name: 'Kusal Mendis', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Pathum Nissanka', role: 'Batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Charith Asalanka', role: 'Batter', batting: 'Left-hand bat', bowling: 'Off-break' },
    { name: 'Wanindu Hasaranga', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Leg-break' },
    { name: 'Maheesh Theekshana', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Off-break' },
  ]},
  { name: 'West Indies', code: 'jm', flag: 'WI', players: [
    { name: 'Shai Hope', role: 'Wicketkeeper batter', batting: 'Right-hand bat', bowling: '—' },
    { name: 'Nicholas Pooran', role: 'Wicketkeeper batter', batting: 'Left-hand bat', bowling: '—' },
    { name: 'Rovman Powell', role: 'Batter', batting: 'Right-hand bat', bowling: 'Right-arm medium' },
    { name: 'Andre Russell', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
    { name: 'Jason Holder', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Right-arm fast-medium' },
  ]},
  { name: 'Zimbabwe', code: 'zw', flag: 'ZIM', players: [
    { name: 'Sikandar Raza', role: 'All-rounder', batting: 'Right-hand bat', bowling: 'Off-break' },
    { name: 'Sean Williams', role: 'All-rounder', batting: 'Left-hand bat', bowling: 'Slow left-arm orthodox' },
    { name: 'Craig Ervine', role: 'Batter', batting: 'Left-hand bat', bowling: 'Off-break' },
    { name: 'Blessing Muzarabani', role: 'Bowler', batting: 'Right-hand bat', bowling: 'Right-arm fast' },
    { name: 'Richard Ngarava', role: 'Bowler', batting: 'Left-hand bat', bowling: 'Left-arm fast-medium' },
  ]},
];

type Bio = { thumbnail?: { source: string }; description?: string };
export default function TeamsDirectory() {
  const [selected, setSelected] = useState<Team | null>(null);
  const [search, setSearch] = useState('');
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [photoErrors, setPhotoErrors] = useState<Record<string, boolean>>({});
  const visibleTeams = useMemo(() => teams.filter(t => t.name.toLowerCase().includes(search.toLowerCase())), [search]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    Promise.all(selected.players.map(async player => {
      try {
        const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(player.name.replaceAll(' ', '_'))}`);
        if (!response.ok) return;
        const bio: Bio = await response.json();
        if (bio.thumbnail?.source && !cancelled) setPhotos(prev => ({ ...prev, [player.name]: bio.thumbnail!.source }));
      } catch { /* Keep the initials fallback when a profile photo is unavailable. */ }
    }));
    return () => { cancelled = true; };
  }, [selected?.name]);

  return (
    <section className="rounded-3xl border border-emerald-300/15 bg-[#0d1824]/90 p-5 shadow-2xl sm:p-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[.25em] text-emerald-300">International cricket directory</p>
          <h2 className="mt-1 text-2xl font-black sm:text-3xl">Explore men's national teams</h2>
          <p className="mt-1 text-sm text-slate-400">Choose a country to explore featured players, roles and profile photos.</p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-slate-400"><Users size={15}/> 12 ICC full members</div>
      </div>
      {selected ? (
        <>
          <button onClick={() => setSelected(null)} className="mb-5 inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-emerald-200 hover:bg-white/5"><ArrowLeft size={16}/> All countries</button>
          <div className="mb-5 flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[.03] p-4">
            <img src={`https://flagcdn.com/w160/${selected.code}.png`} alt={`${selected.name} flag`} className="h-12 w-20 rounded-md object-cover"/>
            <div><h3 className="text-2xl font-black">{selected.name}</h3><p className="text-xs text-slate-400">Men's international team · Featured player directory</p></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {selected.players.map((player, index) => (
              <article key={player.name} className="overflow-hidden rounded-2xl border border-white/10 bg-[#111f2d]">
                <div className="relative h-52 bg-gradient-to-br from-emerald-500/20 via-slate-800 to-slate-950">
                  {photos[player.name] && !photoErrors[player.name] ? <img src={photos[player.name]} alt={player.name} onError={() => setPhotoErrors(prev => ({ ...prev, [player.name]: true }))} className="h-full w-full object-cover object-top"/> : <div className="flex h-full items-center justify-center"><UserRound size={76} className="text-emerald-200/50"/></div>}
                  <span className="absolute bottom-3 left-3 rounded-full border border-white/15 bg-black/65 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-200">{player.role}</span>
                </div>
                <div className="p-4"><h4 className="text-lg font-black">{player.name}</h4><p className="mt-2 text-xs text-slate-400">Batting: <span className="text-slate-200">{player.batting}</span></p><p className="mt-1 text-xs text-slate-400">Bowling: <span className="text-slate-200">{player.bowling}</span></p></div>
              </article>
            ))}
          </div>
          <p className="mt-5 text-xs text-slate-500">This is a starter directory of featured international players, not a live squad announcement. Player profile images are loaded from Wikipedia when available.</p>
        </>
      ) : (
        <>
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2"><Search size={16} className="text-slate-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search country..." className="w-full bg-transparent text-sm text-white outline-none"/></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleTeams.map(team => (
              <button key={team.name} onClick={() => setSelected(team)} className="group flex items-center gap-4 rounded-2xl border border-white/10 bg-[#111f2d] p-4 text-left transition hover:-translate-y-1 hover:border-emerald-300/50 hover:bg-emerald-300/[.06]">
                <img src={`https://flagcdn.com/w160/${team.code}.png`} alt="" className="h-12 w-16 rounded-md object-cover shadow-lg"/>
                <span className="min-w-0 flex-1"><span className="block font-black text-white">{team.name}</span><span className="mt-1 block text-xs text-slate-400">{team.players.length} featured players</span></span>
                <Shield size={17} className="text-emerald-300 transition group-hover:translate-x-1"/>
              </button>
            ))}
          </div>
          {visibleTeams.length === 0 && <p className="py-8 text-center text-sm text-slate-400">No country found.</p>}
        </>
      )}
    </section>
  );
}
