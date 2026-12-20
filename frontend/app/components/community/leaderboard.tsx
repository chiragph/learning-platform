"use client";
import { useEffect, useState } from "react";
import { request, problem } from "./client";
import "./community.css";
type Entry = {
  alias: string;
  rank: number | null;
  xp: number;
  finished: number;
  mine: boolean;
  joined: boolean;
};
type Board = {
  enabled: boolean;
  entries: Entry[];
  total: number;
  me: Entry | null;
};
export function Leaderboard({ admin = false }: { admin?: boolean }) {
  const path = (admin ? "admin" : "community") + "/leaderboard";
  const [board, setBoard] = useState<Board>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<Board>(path, undefined, "GET", controller.signal)
      .then(setBoard)
      .catch((e) => {
        if (!controller.signal.aborted) setError(problem(e));
      });
    return () => controller.abort();
  }, [path]);
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      setBoard(
        await request<Board>(
          path,
          admin ? { enabled: !board?.enabled } : { joined: !board?.me?.joined },
          "PATCH",
        ),
      );
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  const me = board?.me;
  return (
    <section className="community">
      <div className="cm-row">
        <h1>Leaderboard</h1>
        {admin && board && (
          <button className="primary" disabled={busy} onClick={toggle}>
            {board.enabled ? "Disable leaderboard" : "Enable leaderboard"}
          </button>
        )}
      </div>
      <p>Earn XP as you complete activities in published courses.</p>
      {error && <p role="alert">{error}</p>}
      {!board && !error && <p role="status">Loading rankings…</p>}
      {board && !board.enabled && (
        <p className="cm-card">
          {admin
            ? "Students can’t see rankings yet. Enable the leaderboard to let them join."
            : "The leaderboard hasn’t opened yet."}
        </p>
      )}
      {me && (
        <article className="cm-card cm-summary">
          <div className="cm-row">
            <div>
              <small>Your progress · {me.alias}</small>
              <h2>
                {me.xp.toLocaleString()} XP {me.rank && " · #" + me.rank}
              </h2>
            </div>
            <button
              disabled={busy}
              className={me.joined ? "" : "primary"}
              onClick={toggle}
            >
              {me.joined ? "Leave leaderboard" : "Join leaderboard"}
            </button>
          </div>
          <p>
            {me.joined
              ? me.xp
                ? "Your alias and results are visible to other students."
                : "You’ll appear in the rankings after earning XP."
              : "Your results are private. Join to share your alias, XP and completed course count."}
          </p>
        </article>
      )}
      {board && (board.enabled || admin) && (
        <>
          <details className="cm-card">
            <summary>How XP works</summary>
            <p>
              Lesson · 10 XP. Quiz at 70% or higher · 20 XP, or 30 for a perfect
              score. Completed lab with passing browser checks · 30 XP. Reviewed
              workshop · 50 XP. Finish all activities in a course · 100 extra
              XP.
            </p>
            <p>
              Only your best quiz score counts. Each activity counts once.
              Scores reflect the current live courses and may change with the
              curriculum. Equal scores share a rank.
            </p>
          </details>
          <div className="cm-row">
            <h2>Top learners</h2>
            <small>{board.total} ranked · Top 50 shown</small>
          </div>
          {!board.entries.length ? (
            <p className="cm-card">No ranked students yet.</p>
          ) : (
            <>
              <ol className="cm-podium">
                {board.entries.slice(0, 3).map((r) => (
                  <li className="cm-card" key={r.alias}>
                    <strong>#{r.rank}</strong>
                    <span>{r.mine ? "You" : r.alias}</span>
                    <b>{r.xp.toLocaleString()} XP</b>
                  </li>
                ))}
              </ol>
              <table>
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Student</th>
                    <th>Courses</th>
                    <th>XP</th>
                  </tr>
                </thead>
                <tbody>
                  {board.entries.map((r) => (
                    <tr key={r.alias} className={r.mine ? "cm-mine" : ""}>
                      <td>#{r.rank}</td>
                      <td>
                        {r.alias}
                        {r.mine ? " (you)" : ""}
                      </td>
                      <td>{r.finished}</td>
                      <td>{r.xp.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}
