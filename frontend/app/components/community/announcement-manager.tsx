"use client";
import { useState, useEffect, type FormEvent } from "react";
import { type Notice, request, problem, picture } from "./client";
import { NoticeImage } from "./announcement-inbox";
import "./community.css";
const path = "admin/announcements";
function local(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
function status(n: Notice) {
  if (n.archived) return "Archived";
  if (new Date(n.startsAt) > new Date()) return "Scheduled";
  if (n.endsAt && new Date(n.endsAt) <= new Date()) return "Expired";
  return "Live";
}
function Editor({
  item,
  busy,
  save,
  cancel,
}: {
  item?: Notice;
  busy: boolean;
  save: (data: object) => void;
  cancel: () => void;
}) {
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [image, setImage] = useState<string | null | undefined>();
  const [alt, setAlt] = useState(item?.alt ?? "");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const src = image === undefined && item ? picture(item, true) : image;
  function upload(file?: File) {
    if (!file) return;
    setError("");
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 512000
    ) {
      setError("Choose a JPEG, PNG or WebP up to 500 KB.");
      return;
    }
    setReading(true);
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result));
    reader.onerror = () => setError("Couldn’t read this file.");
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(file);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const start = String(values.get("start")),
      end = String(values.get("end"));
    const startsAt = start ? new Date(start) : new Date(),
      endsAt = end ? new Date(end) : null;
    if (endsAt && endsAt <= startsAt) {
      setError("Choose an end time after the start.");
      return;
    }
    setError("");
    save({
      revision: item?.revision,
      title,
      body,
      image,
      alt,
      startsAt,
      endsAt,
      maxViews: Number(values.get("limit")) || null,
    });
  }
  return (
    <form onSubmit={submit} className="cm-card">
      <h2>{item ? "Edit announcement" : "New announcement"}</h2>
      <fieldset disabled={busy || reading}>
        <label>
          Title
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Message
          <textarea
            required
            rows={5}
            maxLength={3000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <label>
          Optional image · PNG, JPEG or WebP up to 500 KB
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              upload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {src && (
          <>
            <label>
              Image description
              <input
                required
                maxLength={200}
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setImage(null);
                setAlt("");
                setError("");
              }}
            >
              Remove image
            </button>
          </>
        )}
        <div className="cm-grid">
          <label>
            Start · blank for now
            <input
              name="start"
              type="datetime-local"
              step="1"
              defaultValue={local(item?.startsAt)}
            />
          </label>
          <label>
            End · optional
            <input
              name="end"
              type="datetime-local"
              step="1"
              defaultValue={local(item?.endsAt)}
            />
          </label>
        </div>
        <label>
          Logins per student · blank for every login
          <input
            name="limit"
            type="number"
            min="1"
            max="100"
            step="1"
            defaultValue={item ? (item.maxViews ?? "") : 1}
          />
        </label>
        <small>
          Times use your device’s time zone. Reminders stop when a student marks
          the message as read. Edits preserve previous views.
        </small>
        {(title || body || src) && (
          <article className="cm-preview">
            <small>Student preview</small>
            <h3>{title}</h3>
            {src && <NoticeImage src={src} alt={alt} />}
            <p className="cm-message">{body}</p>
          </article>
        )}
        {error && (
          <div role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => setError("")}>
              Dismiss
            </button>
          </div>
        )}
        <div className="cm-row">
          <button
            className="primary"
            disabled={
              error.startsWith("Choose a JPEG") ||
              error.startsWith("Couldn’t read")
            }
          >
            {item ? "Save changes" : "Publish announcement"}
          </button>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function AnnouncementManager() {
  const [items, setItems] = useState<Notice[] | null>(null);
  const [edit, setEdit] = useState<Notice | null | undefined>(undefined);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Notice[]>(path, undefined, "GET", controller.signal)
      .then(setItems)
      .catch((e) => {
        if (!controller.signal.aborted) setError(problem(e));
      });
    return () => controller.abort();
  }, []);
  async function save(data: object, old?: Notice) {
    setBusy(true);
    setError("");
    try {
      const updated = await request<Notice>(
        old ? path + "/" + old.id : path,
        data,
        old ? "PATCH" : "POST",
      );
      setItems((current) => [
        updated,
        ...(current ?? []).filter((n) => n.id !== updated.id),
      ]);
      setEdit(undefined);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="community">
      <div className="cm-row">
        <h1>Announcements</h1>
        {edit === undefined && (
          <button
            className="primary"
            onClick={() => setEdit(null)}
            disabled={busy || !items}
          >
            New announcement
          </button>
        )}
      </div>
      <p>
        Send a message to students at sign-in. Active messages also appear in
        their inbox.
      </p>
      {error && <p role="alert">{error}</p>}
      {edit !== undefined ? (
        <Editor
          item={edit ?? undefined}
          save={(data) => save(data, edit ?? undefined)}
          busy={busy}
          cancel={() => {
            setEdit(undefined);
            setError("");
          }}
        />
      ) : !items ? (
        !error && <p role="status">Loading…</p>
      ) : !items.length ? (
        <p className="cm-card">No announcements yet.</p>
      ) : (
        items.map((n) => (
          <article className="cm-card" key={n.id}>
            <div className="cm-row">
              <strong>{status(n)}</strong>
              <small>
                {n.maxViews === null
                  ? "Every login"
                  : n.maxViews === 1
                    ? "Once"
                    : n.maxViews + " logins"}
              </small>
            </div>
            <h2>{n.title}</h2>
            <p className="cm-message">{n.body}</p>
            <small>
              {new Date(n.startsAt).toLocaleString()} –{" "}
              {n.endsAt ? new Date(n.endsAt).toLocaleString() : "No end date"}
              {n.alt ? " · Includes image" : ""}
            </small>
            <div className="cm-row">
              <button disabled={busy} onClick={() => setEdit(n)}>
                Edit
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  save({ revision: n.revision, archived: !n.archived }, n)
                }
              >
                {n.archived ? "Restore" : "Archive"}
              </button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}
