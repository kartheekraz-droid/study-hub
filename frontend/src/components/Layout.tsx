import { NavLink, Outlet } from "react-router-dom";
import { useTimer } from "../context/TimerContext";
import { formatClock } from "../lib/dates";

const NAV = [
  { to: "/", label: "Create", icon: "✨", end: true },
  { to: "/dashboard", label: "Today", icon: "🏠" },
  { to: "/tasks", label: "Tasks", icon: "📋" },
  { to: "/study", label: "Study", icon: "⏱️" },
  { to: "/habits", label: "Habits", icon: "🔥" },
  { to: "/notes", label: "Notes", icon: "📝" },
];

function TimerPill() {
  const { state, elapsed, target } = useTimer();
  if (!state.running && state.accumulatedMs === 0) return null;
  const shown = target === null ? elapsed : Math.max(0, target - elapsed);
  return (
    <NavLink to="/study" className={`timer-pill ${state.running ? "" : "is-paused"}`}>
      <span aria-hidden="true">{state.mode === "break" ? "☕" : "⏱️"}</span>
      {formatClock(shown / 1000)}
      {!state.running && <span className="sr-only"> paused</span>}
    </NavLink>
  );
}

export default function Layout() {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/icon.svg" alt="" width={32} height={32} />
          <span>Study Hub</span>
        </div>
        <nav className="side-nav" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className="side-link">
              <span aria-hidden="true">{n.icon}</span> {n.label}
            </NavLink>
          ))}
          <NavLink to="/settings" className="side-link">
            <span aria-hidden="true">⚙️</span> Settings
          </NavLink>
        </nav>
        <TimerPill />
      </aside>

      <header className="topbar">
        <div className="brand">
          <img src="/icon.svg" alt="" width={28} height={28} />
          <span>Study Hub</span>
        </div>
        <div className="topbar-right">
          <TimerPill />
          <NavLink to="/settings" className="icon-btn" aria-label="Settings">
            ⚙️
          </NavLink>
        </div>
      </header>

      <main className="main">
        <Outlet />
      </main>

      <nav className="bottom-nav" aria-label="Main">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="bottom-link">
            <span aria-hidden="true" className="bottom-icon">
              {n.icon}
            </span>
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
