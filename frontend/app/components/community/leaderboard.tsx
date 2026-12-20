"use client";
import { useEffect, useState } from "react";
import { useOptionalStudentProfile } from "../student/profile-provider";
import { request, problem } from "./client";
import "./community.css";
type Entry = {
  alias: string;
  displayName?: string | null;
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
  membership?: { displayName: string | null } | null;
};
function LearnerName({ entry }: { entry: Entry }) {
  return (
    <>
      <bdi>{entry.displayName || entry.alias}</bdi>
      {entry.mine && " (you)"}
    </>
  );
}

export function Leaderboard({ admin = false }: { admin?: boolean }) {
  const profile = useOptionalStudentProfile();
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
  async function update(
    change:
      | { enabled: boolean }
      | { joined: boolean }
      | { displayName: string | null },
  ) {
    setBusy(true);
    setError("");
    try {
      setBoard(await request<Board>(path, change, "PATCH"));
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  const me = board?.me;
  const shared = me?.displayName ?? board?.membership?.displayName;
  const candidate = profile?.profile.displayName;
  const canShare =
    candidate &&
    candidate !== `Learner ${profile?.studentId}` &&
    !/[@\p{Cc}\p{Bidi_Control}]/u.test(candidate) &&
    /[\p{L}\p{N}\p{S}]/u.test(candidate);
  return (
    <section className="community">
      <div className="cm-row">
        <h1>Leaderboard</h1>
        {admin && board && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => update({ enabled: !board.enabled })}
          >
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
              <small>
                Your progress · <bdi>{shared || me.alias}</bdi>
              </small>
              <h2>
                {me.xp.toLocaleString()} XP {me.rank && " · #" + me.rank}
              </h2>
            </div>
            <button
              disabled={busy}
              className={me.joined ? "" : "primary"}
              onClick={() => update({ joined: !me.joined })}
            >
              {me.joined ? "Leave leaderboard" : "Join leaderboard"}
            </button>
          </div>
          <p>
            {me.joined
              ? me.xp
                ? "Your leaderboard name, XP and completed course count are visible to students and admins."
                : "You’ll appear in the rankings after earning XP."
              : "Your results are private. Join to share your alias, XP and completed course count."}
          </p>
        </article>
      )}
      {!admin && (me?.joined || board?.membership) && (
        <section className="cm-card" aria-labelledby="cm-name-heading">
          <h2 id="cm-name-heading">Leaderboard name</h2>
          {shared ? (
            <p>
              Shared with students and admins as{" "}
              <strong>
                <bdi>{shared}</bdi>
              </strong>
              . You can switch back to your alias at any time.
            </p>
          ) : (
            <p>
              You’re using an alias. Your profile name stays private unless you
              share it.
            </p>
          )}
          {board?.enabled &&
            candidate !== shared &&
            (canShare ? (
              <p>
                Share{" "}
                <strong>
                  <bdi>{candidate}</bdi>
                </strong>{" "}
                from this device on both leaderboards. Future profile edits stay
                private until you share again.
              </p>
            ) : (
              <p>
                Choose a display name without an email address in your profile
                to share it.
              </p>
            ))}
          <div className="cm-row">
            {board?.enabled && canShare && candidate !== shared && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => update({ displayName: candidate })}
              >
                {shared ? "Update shared name" : "Share profile name"}
              </button>
            )}
            {shared && (
              <button
                disabled={busy}
                onClick={() => update({ displayName: null })}
              >
                Use alias
              </button>
            )}
            {!board?.enabled && (
              <button disabled={busy} onClick={() => update({ joined: false })}>
                Leave leaderboard
              </button>
            )}
          </div>
        </section>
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
                    <span>
                      <LearnerName entry={r} />
                    </span>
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
                        <LearnerName entry={r} />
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
