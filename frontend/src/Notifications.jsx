import React, { useEffect, useState } from "react";
const time = (value) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
export default function Notifications({ api, roomName, operator, onKeys }) {
  const [rows, setRows] = useState([]),
    [error, setError] = useState(""),
    [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    let running = false;
    async function load() {
      if (running) return;
      running = true;
      try {
        const result = await api("/api/notifications");
        if (active) {
          setRows(result);
          setError("");
        }
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        running = false;
      }
    }
    load();
    const timer = setInterval(load, 30000);
    const visible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return (
    <section className="notifications" aria-label="Avisos de devolução">
      <button
        className="secondary"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        Avisos de devolução ({rows.length})
      </button>
      {error && (
        <p role="status" className="notice error">
          Não foi possível atualizar os avisos. {error}
        </p>
      )}
      {(expanded || rows.length > 0) && (
        <div aria-live="polite">
          {!rows.length && !error && (
            <p className="muted">Nenhuma devolução próxima ou em atraso.</p>
          )}
          {rows.map((row) => (
            <article
              className={
                "return-notice " + (row.type === "OVERDUE" ? "overdue" : "")
              }
              key={row.id}
            >
              <strong>
                {row.type === "OVERDUE"
                  ? "Devolução em atraso"
                  : "Está chegando a hora de devolver a chave"}
              </strong>
              <p>
                {roomName(row.roomId)} · Devolução{" "}
                {row.type === "OVERDUE" ? "prevista para" : "até"}{" "}
                {time(row.dueAt)} (São Paulo).
              </p>
              {operator && <p>Responsável: {row.responsibleName}</p>}
              <small>
                {row.type === "OVERDUE"
                  ? "A chave continua sob responsabilidade do usuário até a devolução ser registrada."
                  : "Entregue a chave à secretaria para registrar a devolução."}
              </small>
              {operator && (
                <button className="secondary" onClick={onKeys}>
                  Abrir controle de chaves
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
