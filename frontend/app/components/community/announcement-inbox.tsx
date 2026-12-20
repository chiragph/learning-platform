"use client";
import { useEffect, useRef, useState } from "react";
import { request, picture, problem, type Notice } from "./client";
import "./community.css";

const path = "community/announcements";
export function AnnouncementInbox() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Notice[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const manual = useRef(false);
  useEffect(() => {
    let active = true;
    // Defer the claim until the shell mounts, including React's development remount.
    const timer = window.setTimeout(() => {
      request<Notice[]>(path + "/arrival", {})
        .then((data) => {
          if (active && !manual.current && data.length) {
            setItems(data);
            dialog.current?.showModal();
          }
        })
        .catch(() => {
          /* The inbox remains available if the popup request fails. */
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);
  async function open() {
    manual.current = true;
    setHistory(true);
    setError("");
    setBusy(true);
    setItems([]);
    dialog.current?.showModal();
    try {
      setItems(await request<Notice[]>(path));
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  async function acknowledge(id: string) {
    setError("");
    setBusy(true);
    try {
      await request(path + "/" + id + "/acknowledge", {});
      setItems((old) =>
        old.map((n) => (n.id === id ? { ...n, acknowledged: true } : n)),
      );
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="student-icon-button"
        aria-label="Announcements"
        title="Announcements"
        onClick={open}
        disabled={busy}
      >
        <svg
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 20a2.4 2.4 0 0 0 4 0M12 2v1" />
        </svg>
      </button>
      <dialog
        ref={dialog}
        className="community cm-dialog"
        aria-labelledby="inbox-heading"
      >
        <div className="cm-row">
          <h2 id="inbox-heading">{history ? "Announcements" : "What’s new"}</h2>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {error && <p role="alert">{error}</p>}
        {!items.length && !error && (
          <p role="status">{busy ? "Loading…" : "No active announcements."}</p>
        )}
        {items.map((n) => (
          <article className="cm-card" key={n.id}>
            <small>{new Date(n.startsAt).toLocaleDateString()}</small>
            <h3>{n.title}</h3>
            {n.alt && <NoticeImage src={picture(n)!} alt={n.alt} />}
            <p className="cm-message">{n.body}</p>
            {n.acknowledged ? (
              <small>Marked as read</small>
            ) : (
              <button
                className="primary"
                disabled={busy}
                onClick={() => acknowledge(n.id)}
              >
                Mark as read
              </button>
            )}
          </article>
        ))}
        {items.some((n) => !n.acknowledged) && (
          <small>
            Mark as read to stop reminders. You can reopen active announcements
            from the bell.
          </small>
        )}
      </dialog>
    </>
  );
}

export function NoticeImage({ src, alt }: { src: string; alt: string }) {
  // Authenticated images require same-origin cookies on the browser request.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="cm-image" src={src} alt={alt} />;
}
