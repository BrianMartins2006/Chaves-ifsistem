import Notifications from "./Notifications.jsx";
import SsoTransition from "./SsoTransition.jsx";
import AuthUsers from "./AuthUsers.jsx";
import PortalLink from "./PortalLink.jsx";
import Brand from "./Brand.jsx";
import React, { useEffect, useState, useRef, useId } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import RoomAgenda from "./RoomAgenda.jsx";
import { normalizeSearch, shiftDate, checkoutState } from "./schedule.js";
const InstituteTimetable = React.lazy(() => import("./InstituteTimetable.jsx"));

const labels = {
  PENDING: "Pendente",
  EXPIRED: "Prazo encerrado",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  CANCELLED: "Cancelada",
  CHECKED_OUT: "Retirada",
  RETURNED: "Devolvida",
  AVAILABLE: "Disponível",
  CLASS: "Em aula",
  RESERVATION: "Reservada",
  MIXED: "Ocupada",
  ADMINISTRADOR: "Administrador",
  SERVIDOR: "Servidor",
  PROFESSOR: "Professor",
  ALUNO: "Aluno",
};
const apiBase = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const zone = "America/Sao_Paulo";
function parts(date) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, p.value]),
  );
}
function inputTime(date) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function instant(value) {
  const [y, m, d, h, n] = value.split(/[-T:]/).map(Number);
  const wall = Date.UTC(y, m - 1, d, h, n);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(t));
    t =
      wall - (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t);
  }
  if (inputTime(new Date(t)) !== value) throw Error("Horário inválido.");
  return new Date(t).toISOString();
}
const fmt = (v, z = zone) =>
  v
    ? new Intl.DateTimeFormat("pt-BR", {
        timeZone: z,
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(v))
    : "—";
function Badge({ value }) {
  return <span className={`badge ${value}`}>{labels[value] || value}</span>;
}
function Field({ label, ...props }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={props.id || id}>{label}</label>
      <span className="input-control">
        <input id={id} {...props} />
      </span>
    </div>
  );
}

function App() {
  const sessionEpoch = useRef(0);
  const reservationLoadId = useRef(0);
  const roomsLoadId = useRef(0);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState("");
  useEffect(() => {
    let active = true;
    sessionStorage.removeItem("ifconect.logout");
    window.IfsistemSSO.getToken()
      .then(async (access) => {
        if (!active) return;
        if (access) {
          setUser(window.IfsistemSSO.usuario());
          setReservationView(
            ["ADMINISTRADOR", "SERVIDOR"].includes(
              window.IfsistemSSO.usuario()?.perfil,
            )
              ? "PENDING"
              : "ACTIVE",
          );
          setToken(access);
        } else await window.IfsistemSSO.login();
      })
      .catch((e) => {
        if (active) setMessage({ error: true, text: e.message });
      });
    return () => {
      active = false;
    };
  }, []);
  const reservationLock = useRef(false),
    reservationNotice = useRef(null);
  const [reservationSending, setReservationSending] = useState(false);
  const [sentReservations, setSentReservations] = useState({});
  const [reservationError, setReservationError] = useState(null);
  const [token, setToken] = useState(null),
    [user, setUser] = useState(null),
    [tab, setTab] = useState("rooms");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(null);
  const [rooms, setRooms] = useState([]),
    [reservations, setReservations] = useState({ content: [], totalPages: 0 }),
    [keys, setKeys] = useState([]),
    [history, setHistory] = useState({ content: [], totalPages: 0 });
  const [roomSearch, setRoomSearch] = useState("");
  const [agendaError, setAgendaError] = useState("");
  const [agendaLoading, setAgendaLoading] = useState(false),
    [agendaReload, setAgendaReload] = useState(0);
  const [selected, setSelected] = useState(""),
    [date, setDate] = useState(inputTime(new Date()).slice(0, 10)),
    [availability, setAvailability] = useState(null);
  const [reservationView, setReservationView] = useState("ACTIVE"),
    [reservationRoom, setReservationRoom] = useState("");
  const [page, setPage] = useState(0),
    [historyPage, setHistoryPage] = useState(0),
    [status, setStatus] = useState("");
  const [start, setStart] = useState(
      inputTime(new Date(Date.now() + 15 * 60000)),
    ),
    [end, setEnd] = useState(inputTime(new Date(Date.now() + 75 * 60000)));
  const reservationKey = JSON.stringify([selected, start, end]);
  const sentReservation = sentReservations[reservationKey];
  useEffect(() => {
    if (sentReservation || reservationError?.key === reservationKey) {
      reservationNotice.current?.focus({ preventScroll: true });
      reservationNotice.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [sentReservation, reservationError, reservationKey]);
  async function requestReservation(e) {
    e.preventDefault();
    if (reservationLock.current || sentReservation) return;
    reservationLock.current = true;
    const epoch = sessionEpoch.current,
      key = reservationKey;
    setReservationSending(true);
    setReservationError(null);
    try {
      const startTime = instant(start),
        endTime = instant(end);
      if (Date.parse(startTime) <= Date.now())
        throw Error(
          "Escolha um início futuro para permitir a avaliação da solicitação.",
        );
      if (startTime >= endTime)
        throw Error("O início deve ser anterior ao fim.");
      const result = await api("/api/reservations", "POST", {
        roomId: selected,
        startTime,
        endTime,
      });
      if (epoch === sessionEpoch.current)
        setSentReservations((previous) => ({ ...previous, [key]: result }));
    } catch (error) {
      if (epoch === sessionEpoch.current)
        setReservationError({ key, text: error.message });
    } finally {
      reservationLock.current = false;
      setReservationSending(false);
    }
  }
  const [review, setReview] = useState(null),
    [reason, setReason] = useState("");
  const operator = ["ADMINISTRADOR", "SERVIDOR"].includes(user?.perfil),
    admin = user?.perfil === "ADMINISTRADOR";
  function logout() {
    window.IfsistemSSO.logout().catch((e) =>
      setMessage({ error: true, text: e.message }),
    );
    sessionEpoch.current++;
    setSentReservations({});
    setReservationError(null);
    setToken(null);
    setUser(null);
    setRooms([]);
    setRoomsLoading(true);
    setRoomsError("");

    setKeys([]);
    setHistory({ content: [] });
    setReservations({ content: [] });
    setAvailability(null);
    setSelected("");
    setRoomSearch("");
    setTab("rooms");
    setPage(0);
    setHistoryPage(0);
    setReview(null);
  }
  async function api(path, method = "GET", body, auth = token, signal) {
    const epoch = sessionEpoch.current;
    const r = await window.IfsistemSSO.fetch(apiBase + path, {
      method,
      signal,
      headers: {
        Accept: "application/json",

        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (epoch !== sessionEpoch.current)
      throw Error("A sessão mudou. Repita a operação.");
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!r.ok) {
      if (r.status === 401 && auth) logout();
      throw Error(
        data?.detail ||
          data?.message ||
          (r.status === 401
            ? "CPF ou senha inválidos."
            : `Não foi possível concluir a operação (${r.status}).`),
      );
    }
    return data;
  }
  async function task(action) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (e) {
      setMessage({ error: true, text: e.message });
    } finally {
      setBusy(false);
    }
  }
  async function loadRooms() {
    const sequence = ++roomsLoadId.current,
      epoch = sessionEpoch.current;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    setRoomsLoading(true);
    setRoomsError("");
    try {
      const result = await api(
        "/api/rooms",
        "GET",
        undefined,
        token,
        controller.signal,
      );
      if (!Array.isArray(result))
        throw Error(
          "Resposta inválida ao consultar os espaços. Tente novamente.",
        );
      if (sequence === roomsLoadId.current && epoch === sessionEpoch.current)
        setRooms(result);
    } catch (error) {
      if (sequence === roomsLoadId.current && epoch === sessionEpoch.current)
        setRoomsError(
          error.name === "AbortError"
            ? "A consulta demorou mais que o esperado. Tente novamente em instantes."
            : error.message.includes("Room source unavailable")
              ? "Não foi possível consultar a planilha de salas e laboratórios. Tente novamente em instantes."
              : error.message === "Failed to fetch"
                ? "Não foi possível conectar ao servidor. Confira sua conexão e tente novamente."
                : error.message,
        );
    } finally {
      clearTimeout(timeout);
      if (sequence === roomsLoadId.current && epoch === sessionEpoch.current)
        setRoomsLoading(false);
    }
  }
  async function loadReservations() {
    const sequence = ++reservationLoadId.current;
    const result = await api(
      `/api/reservations?view=${reservationView}&page=${page}&size=10${reservationRoom ? "&roomId=" + encodeURIComponent(reservationRoom) : ""}`,
    );
    if (sequence === reservationLoadId.current) setReservations(result);
  }
  async function loadKeys() {
    const [k, h] = await Promise.all([
      api("/api/keys/status"),
      api(`/api/keys/history?page=${historyPage}&size=10`),
    ]);
    setKeys(k);
    setHistory(h);
  }
  useEffect(() => {
    if (!token) return;
    loadRooms();
  }, [token]);
  useEffect(() => {
    if (!token) return;
    task(async () => {
      if (tab === "reservations") await loadReservations();
      if (tab === "keys" && operator) await loadKeys();
    });
  }, [token, tab, page, status, historyPage, reservationView, reservationRoom]);
  useEffect(() => {
    if (!token || tab !== "reservations") return;
    const timer = setInterval(() => {
      loadReservations().catch((e) =>
        setMessage({ error: true, text: e.message }),
      );
    }, 30000);
    return () => clearInterval(timer);
  }, [token, tab, page, reservationView, reservationRoom]);
  useEffect(() => {
    if (!token || tab !== "rooms" || !selected || !date) {
      setAvailability(null);
      setAgendaLoading(false);
      setAgendaError("");
      return;
    }
    let active = true;
    setAgendaLoading(true);
    setAgendaError("");
    setAvailability(null);
    setMessage(null);
    api(`/api/rooms/${encodeURIComponent(selected)}/availability?date=${date}`)
      .then((data) => {
        if (active) setAvailability(data);
      })
      .catch((error) => {
        if (active) setAgendaError(error.message);
      })
      .finally(() => {
        if (active) setAgendaLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, tab, selected, date, agendaReload]);
  function selectRoom(id) {
    setSelected(id);
    setAgendaReload((value) => value + 1);
    requestAnimationFrame(() => {
      const agenda = document.getElementById("room-agenda");
      if (!agenda) return;
      const mobile = window.matchMedia("(max-width:700px)").matches;
      const headerHeight = mobile
        ? document.querySelector(".sidebar")?.getBoundingClientRect().height ||
          0
        : 0;
      agenda.style.scrollMarginTop = `${headerHeight + 24}px`;
      agenda.focus({ preventScroll: true });
      agenda.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "start",
      });
    });
  }
  const filteredRooms = rooms.filter((room) =>
    normalizeSearch(room.name).includes(normalizeSearch(roomSearch)),
  );
  const roomName = (id) => rooms.find((r) => r.id === id)?.name || id;
  const person = (id) =>
    id === user?.id ? user.nome : "Solicitante da reserva";
  async function mutate(path, body, success) {
    await api(path, "POST", body);
    setMessage({ text: success });
    if (tab === "reservations") await loadReservations();
    if (tab === "keys") await loadKeys();
  }
  if (!token)
    return <SsoTransition error={message?.error ? message.text : null} />;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <PortalLink />
        <p className="nav-caption">GESTÃO DE ESPAÇOS</p>
        <nav>
          {[
            ["rooms", "Salas e disponibilidade", "▦"],
            ["timetable", "Horários de aulas", "◷"],
            ["reservations", "Reservas", "▤"],
            ...(operator
              ? [
                  ["keys", "Controle de chaves", "⚿"],
                  ["users", "Usuários", "♙"],
                ]
              : []),
          ].map(([id, label, icon]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              onClick={() => {
                setTab(id);
                setMessage(null);
              }}
            >
              <span aria-hidden="true">{icon}</span>
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-module">
          <strong>Salas, reservas e chaves</strong>
          <p>Organize os espaços e acompanhe suas solicitações.</p>
        </div>
        <div className="sidebar-bottom">
          <div className="avatar">{user.nome.slice(0, 1)}</div>
          <strong>{user.nome}</strong>
          <small>{labels[user.perfil]}</small>
          <button className="logout" onClick={logout}>
            Sair da conta
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span>
            Gestão de espaços{" "}
            <span className="muted">
              /{" "}
              {
                {
                  rooms: "Salas",
                  timetable: "Horários de aulas",
                  reservations: "Reservas",
                  keys: "Chaves",
                  users: "Pessoas",
                }[tab]
              }
            </span>
          </span>
          <time className="header-date" dateTime={new Date().toISOString()}>
            {new Intl.DateTimeFormat("pt-BR", {
              timeZone: zone,
              day: "numeric",
              month: "long",
              year: "numeric",
              weekday: "long",
            }).format(new Date())}
          </time>
        </header>
        <main className="content">
          <div className="heading">
            <div>
              <span className="eyebrow">
                {new Intl.DateTimeFormat("pt-BR", {
                  timeZone: zone,
                  year: "numeric",
                  month: "long",
                })
                  .format(new Date())
                  .toLocaleUpperCase("pt-BR")}
              </span>
              <h1>
                {
                  {
                    rooms: "Encontre seu espaço",
                    timetable: "A grade do instituto, na sua mão",
                    reservations: "Suas reservas, organizadas",
                    keys: "Cada chave em seu lugar",
                    users: "Pessoas do campus",
                  }[tab]
                }
              </h1>
              <p>
                {
                  {
                    rooms:
                      "Consulte salas e organize seu horário com tranquilidade.",
                    timetable:
                      "Consulte as turmas, disciplinas e horários do campus.",
                    reservations: operator
                      ? "Avalie solicitações e acompanhe os horários aprovados."
                      : "Acompanhe suas solicitações e decisões.",
                    keys: "Registre retiradas e devoluções, sem perder o histórico.",
                    users: "Cadastre pessoas com o perfil de acesso adequado.",
                  }[tab]
                }
              </p>
            </div>
            <Badge value={user.perfil} />
          </div>
          <Notifications
            api={api}
            roomName={roomName}
            operator={operator}
            onKeys={() => setTab("keys")}
          />
          {message && (
            <div
              className={"notice " + (message.error ? "error" : "")}
              role="alert"
            >
              {message.text}
            </div>
          )}
          {busy && (
            <p role="status" className="loading">
              Atualizando…
            </p>
          )}
          {tab === "rooms" && (
            <>
              <div className="stats">
                <article>
                  <span>Espaços disponíveis na fonte</span>
                  <strong>
                    {roomsLoading
                      ? "…"
                      : roomsError && !rooms.length
                        ? "—"
                        : rooms.length}
                  </strong>
                  <small>Dados da planilha configurada</small>
                </article>
                <article>
                  <span>Fuso dos horários</span>
                  <strong className="small-number">São Paulo</strong>
                  <small>America/Sao_Paulo</small>
                </article>
                <article>
                  <span>Comece por aqui</span>
                  <strong className="small-number">Sala + horário</strong>
                  <small>Escolha um espaço para reservar</small>
                </article>
              </div>
              <div className="rooms-layout">
                <section className="card">
                  <h2>Salas do campus</h2>
                  <p className="muted">
                    Selecione uma sala para consultar ou reservar.
                  </p>
                  <Field
                    label="Buscar sala"
                    type="search"
                    placeholder="Ex.: Sala 114, laboratório…"
                    value={roomSearch}
                    onChange={(event) => setRoomSearch(event.target.value)}
                  />
                  {roomsLoading && (
                    <p className="room-count" role="status">
                      Carregando salas e laboratórios… A primeira consulta pode
                      levar alguns instantes.
                    </p>
                  )}
                  {!roomsLoading && !roomsError && (
                    <p className="room-count" role="status">
                      {filteredRooms.length} espaços encontrados
                    </p>
                  )}
                  {roomsError && (
                    <div className="notice error" role="alert">
                      <strong>Não foi possível atualizar os espaços</strong>
                      <p>{roomsError}</p>
                      {!!rooms.length && (
                        <p>
                          A última lista carregada continua disponível abaixo.
                        </p>
                      )}
                      <button
                        className="secondary"
                        disabled={roomsLoading}
                        onClick={loadRooms}
                      >
                        {roomsLoading ? "Carregando…" : "Tentar novamente"}
                      </button>
                    </div>
                  )}
                  {rooms.length > 0 && filteredRooms.length === 0 && (
                    <p className="empty">Nenhuma sala corresponde à busca.</p>
                  )}
                  <div className="key-grid room-grid">
                    {filteredRooms.map((r) => (
                      <button
                        className={
                          "key-card room-card " +
                          (selected === r.id ? "selected" : "")
                        }
                        key={r.id}
                        aria-pressed={selected === r.id}
                        onClick={() => selectRoom(r.id)}
                      >
                        <span className="room-icon" aria-hidden="true">
                          ▦
                        </span>
                        <span>
                          <strong>{r.name}</strong>
                          <small>
                            {r.building || "Espaço do campus"}
                            {r.capacity ? " · " + r.capacity + " lugares" : ""}
                          </small>
                        </span>
                        <span className="room-pick">
                          {selected === r.id ? "Selecionada" : "Selecionar"}
                        </span>
                      </button>
                    ))}
                  </div>
                  {!rooms.length && !roomsLoading && !roomsError && (
                    <div className="empty">
                      <p>Nenhuma sala ou laboratório foi informado na fonte.</p>
                      <button className="secondary" onClick={loadRooms}>
                        Atualizar espaços
                      </button>
                    </div>
                  )}
                </section>
                <section
                  className="card"
                  id="room-agenda"
                  tabIndex={-1}
                  aria-label="Agenda da sala selecionada"
                >
                  <span className="eyebrow">PLANEJE SEU HORÁRIO</span>
                  <h2>
                    {selected ? roomName(selected) : "Selecione uma sala"}
                  </h2>
                  {!selected && (
                    <p className="muted">
                      Clique em uma sala para ver automaticamente todos os
                      intervalos livres e ocupados.
                    </p>
                  )}
                  <form
                    className="agenda-controls"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setAgendaReload((value) => value + 1);
                    }}
                  >
                    <button
                      type="button"
                      className="secondary"
                      disabled={!selected || agendaLoading}
                      onClick={() => setDate(shiftDate(date, -1))}
                    >
                      Dia anterior
                    </button>
                    <Field
                      label="Dia da consulta"
                      type="date"
                      value={date}
                      onChange={(event) => setDate(event.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={!selected || agendaLoading}
                      onClick={() => setDate(shiftDate(date, 1))}
                    >
                      Próximo dia
                    </button>
                    <button
                      type="submit"
                      className="secondary"
                      disabled={!selected || agendaLoading}
                    >
                      Atualizar agenda
                    </button>
                  </form>
                  {agendaError && (
                    <div className="notice error" role="alert">
                      {agendaError}
                    </div>
                  )}
                  {agendaLoading && (
                    <p role="status" className="loading">
                      Carregando todos os horários da sala…
                    </p>
                  )}
                  {availability && (
                    <RoomAgenda
                      availability={availability}
                      onChooseSlot={(slot) => {
                        setStart(inputTime(new Date(slot.startTime)));
                        setEnd(inputTime(new Date(slot.endTime)));
                        document.getElementById("reservation-start")?.focus();
                      }}
                    />
                  )}
                  <hr />
                  <h3>Solicitar reserva</h3>
                  <p className="muted">
                    Reservas das 07h às 23h, no horário de São Paulo.
                  </p>
                  <form
                    onSubmit={requestReservation}
                    aria-busy={reservationSending}
                  >
                    <Field
                      label="Início · horário de São Paulo"
                      id="reservation-start"
                      type="datetime-local"
                      required
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                    <Field
                      label="Fim · horário de São Paulo"
                      type="datetime-local"
                      required
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                    <button
                      disabled={
                        !selected ||
                        busy ||
                        reservationSending ||
                        !!sentReservation
                      }
                    >
                      {reservationSending
                        ? "Enviando solicitação…"
                        : sentReservation
                          ? "Solicitação enviada"
                          : "Solicitar reserva"}
                    </button>
                    {sentReservation && (
                      <div
                        className="reservation-feedback"
                        role="status"
                        tabIndex={-1}
                        ref={reservationNotice}
                      >
                        <span
                          className="reservation-feedback-icon"
                          aria-hidden="true"
                        >
                          ✓
                        </span>
                        <div>
                          <strong>Solicitação enviada com sucesso!</strong>
                          <p>
                            {roomName(sentReservation.roomId)} ·{" "}
                            {fmt(sentReservation.startTime)} até{" "}
                            {fmt(sentReservation.endTime)}.
                          </p>
                          <p>
                            Sua solicitação está pendente de avaliação. Você não
                            precisa enviar novamente.
                          </p>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => {
                              setPage(0);
                              setStatus("");
                              setReservationView("PENDING");
                              setTab("reservations");
                            }}
                          >
                            Ver minhas reservas
                          </button>
                        </div>
                      </div>
                    )}
                    {reservationError?.key === reservationKey && (
                      <div
                        className="reservation-feedback reservation-feedback-error"
                        role="alert"
                        tabIndex={-1}
                        ref={reservationNotice}
                      >
                        <span
                          className="reservation-feedback-icon"
                          aria-hidden="true"
                        >
                          !
                        </span>
                        <div>
                          <strong>Não foi possível enviar a solicitação</strong>
                          <p>{reservationError.text}</p>
                        </div>
                      </div>
                    )}
                  </form>
                </section>
              </div>
            </>
          )}
          {tab === "users" && operator && <AuthUsers currentUser={user} />}
          {tab === "timetable" && (
            <React.Suspense
              fallback={
                <p role="status">Carregando os horários do instituto…</p>
              }
            >
              <InstituteTimetable />
            </React.Suspense>
          )}
          {tab === "reservations" && (
            <section className="card">
              <div className="section-head">
                <h2>
                  {operator ? "Solicitações e reservas" : "Minhas reservas"}
                </h2>
                <label>
                  Sala
                  <select
                    value={reservationRoom}
                    onChange={(e) => {
                      setReservationRoom(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">Todas as salas</option>
                    {rooms.map((room) => (
                      <option key={room.id} value={room.id}>
                        {room.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div
                className="reservation-tabs"
                aria-label="Período das reservas"
              >
                {Object.entries({
                  PENDING: "Aguardando aprovação",
                  UPCOMING: "Próximas",
                  CURRENT: "Em andamento",
                  HISTORY: "Histórico",
                  ACTIVE: "Todas ativas",
                }).map(([value, label]) => (
                  <button
                    key={value}
                    className={reservationView === value ? "" : "secondary"}
                    aria-pressed={reservationView === value}
                    onClick={() => {
                      setReservationView(value);
                      setPage(0);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="muted">
                {reservationView === "HISTORY"
                  ? "Reservas encerradas, canceladas, rejeitadas e solicitações cujo prazo de aprovação terminou. O histórico é preservado."
                  : "A aprovação deve ocorrer antes do início do horário solicitado. A lista se atualiza automaticamente a cada 30 segundos."}
              </p>
              <div className="table-scroll">
                <table className="responsive-table">
                  <thead>
                    <tr>
                      <th>Sala</th>
                      <th>Período</th>
                      <th>Situação</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reservations.content.map((r) => (
                      <tr key={r.id}>
                        <td data-label="Sala">
                          <strong>{roomName(r.roomId)}</strong>
                          <Badge value={r.status} />
                          {r.rejectionReason && (
                            <small>{r.rejectionReason}</small>
                          )}
                        </td>
                        <td data-label="Período">
                          {fmt(r.startTime)}
                          <br />
                          {fmt(r.endTime)}
                        </td>
                        <td data-label="Situação">
                          <Badge value={r.status} />
                          {r.status === "PENDING" && (
                            <small>
                              Prazo de aprovação: {fmt(r.startTime)}
                            </small>
                          )}
                        </td>
                        <td data-label="Ações">
                          <div className="actions">
                            {operator && r.status === "PENDING" && (
                              <>
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    task(() =>
                                      mutate(
                                        `/api/reservations/${r.id}/approve`,
                                        undefined,
                                        "Reserva aprovada.",
                                      ),
                                    )
                                  }
                                >
                                  Aprovar
                                </button>
                                <button
                                  className="secondary"
                                  onClick={() => {
                                    setReview(r);
                                    setReason("");
                                  }}
                                >
                                  Rejeitar
                                </button>
                              </>
                            )}
                            {["PENDING", "APPROVED"].includes(r.status) && (
                              <button
                                className="text-button danger"
                                disabled={busy}
                                onClick={() =>
                                  task(() =>
                                    mutate(
                                      `/api/reservations/${r.id}/cancel`,
                                      undefined,
                                      "Reserva cancelada.",
                                    ),
                                  )
                                }
                              >
                                Cancelar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!reservations.content.length && (
                <div className="empty">
                  Nenhuma reserva encontrada para esta consulta.
                </div>
              )}
              <Pagination
                page={page}
                total={reservations.totalPages}
                setPage={setPage}
                busy={busy}
              />
            </section>
          )}
          {tab === "keys" && (
            <>
              <section className="card">
                <h2>Situação das chaves</h2>
                <div className="key-grid">
                  {keys.map((k) => (
                    <article className="key-card" key={k.roomId}>
                      <span className="room-icon">⚿</span>
                      <h3>{roomName(k.roomId)}</h3>
                      <Badge value={k.status} />
                      {k.checkoutAt && (
                        <small>Retirada em {fmt(k.checkoutAt)}</small>
                      )}
                    </article>
                  ))}
                </div>
              </section>
              <section className="card">
                <h2>Registrar retirada</h2>
                <p className="muted">
                  Confira as reservas de hoje. Para retirar, selecione uma
                  reserva aprovada e vigente. A chave ficará vinculada ao
                  solicitante.
                </p>
                <Checkout
                  keys={keys}
                  api={api}
                  task={task}
                  busy={busy}
                  roomName={roomName}
                  onDone={async () => {
                    setMessage({ text: "Retirada registrada." });
                    await loadKeys();
                  }}
                />
              </section>
              <section className="card">
                <h2>Histórico de movimentações</h2>
                <div className="table-scroll">
                  <table className="responsive-table">
                    <thead>
                      <tr>
                        <th>Sala</th>
                        <th>Retirada</th>
                        <th>Devolução</th>
                        <th>Situação</th>
                        <th>Ação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.content.map((m) => (
                        <tr key={m.id}>
                          <td data-label="Sala">{roomName(m.roomId)}</td>
                          <td data-label="Retirada">{fmt(m.checkoutAt)}</td>
                          <td data-label="Devolução">{fmt(m.checkinAt)}</td>
                          <td data-label="Situação">
                            <Badge value={m.status} />
                          </td>
                          <td data-label="Ação">
                            {m.status === "CHECKED_OUT" && (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  task(() =>
                                    mutate(
                                      "/api/keys/checkin",
                                      { movementId: m.id },
                                      "Devolução registrada.",
                                    ),
                                  )
                                }
                              >
                                Devolver chave
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!history.content.length && (
                  <div className="empty">Nenhuma movimentação registrada.</div>
                )}
                <Pagination
                  page={historyPage}
                  total={history.totalPages}
                  setPage={setHistoryPage}
                  busy={busy}
                />
              </section>
            </>
          )}
        </main>
        <footer>IFConect · Gestão de espaços do campus</footer>
      </div>
      {review && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-title"
          >
            <h2 id="review-title">Rejeitar solicitação</h2>
            <p>
              {roomName(review.roomId)} · {fmt(review.startTime)}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                task(async () => {
                  await mutate(
                    `/api/reservations/${review.id}/reject`,
                    { reason },
                    "Solicitação rejeitada.",
                  );
                  setReview(null);
                });
              }}
            >
              <label>
                Motivo
                <textarea
                  autoFocus
                  required
                  maxLength="1000"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="actions">
                <button disabled={busy}>Confirmar rejeição</button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setReview(null)}
                >
                  Voltar
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
function Pagination({ page, total, setPage, busy }) {
  return (
    <div className="pagination">
      <button
        className="secondary"
        disabled={busy || page === 0}
        onClick={() => setPage(page - 1)}
      >
        Anterior
      </button>
      <span>
        Página {page + 1} de {Math.max(total || 0, 1)}
      </span>
      <button
        className="secondary"
        disabled={busy || page + 1 >= (total || 0)}
        onClick={() => setPage(page + 1)}
      >
        Próxima
      </button>
    </div>
  );
}
function CheckoutNotice({ title, children, error = false }) {
  return (
    <div
      className={`checkout-notice${error ? " checkout-notice-error" : ""}`}
      role="alert"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6m0 3v1" />
      </svg>
      <div>
        <strong>{title}</strong>
        <p>{children}</p>
      </div>
    </div>
  );
}
function Checkout({ api, task, busy, roomName, onDone, keys }) {
  const [checkoutError, setCheckoutError] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [rows, setRows] = useState([]),
    [selected, setSelected] = useState(""),
    [page, setPage] = useState(0),
    [total, setTotal] = useState(0);
  const reservation = rows.find((row) => row.id === selected);
  const state =
    reservation && reservation.status !== "APPROVED"
      ? "NOT_APPROVED"
      : checkoutState(
          reservation,
          now,
          keys.find((key) => key.roomId === reservation?.roomId)?.status,
        );
  const impediment =
    state === "FUTURE"
      ? `Retirada liberada a partir de ${fmt(reservation.startTime)} (horário de São Paulo).`
      : state === "ENDED"
        ? "Esta reserva já terminou. Selecione uma reserva em andamento."
        : state === "CHECKED_OUT"
          ? "A chave desta sala já foi retirada. Registre a devolução antes de uma nova retirada."
          : "";
  async function load(preserveSelection = false) {
    const r = await api(`/api/reservations?view=TODAY&page=${page}&size=20`);
    setRows(r.content);
    setTotal(r.totalPages);
    setSelected((previous) =>
      preserveSelection &&
      r.content.some((row) => row.id === previous && row.status === "APPROVED")
        ? previous
        : "",
    );
  }
  useEffect(() => {
    task(load);
    const timer = setInterval(
      () => load(true).catch((error) => setCheckoutError(error.message)),
      30000,
    );
    return () => clearInterval(timer);
  }, [page]);
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (state !== "READY") return;
          task(async () => {
            setCheckoutError("");
            try {
              await api("/api/keys/checkout", "POST", {
                reservationId: selected,
              });
            } catch (error) {
              setCheckoutError(error.message);
              return;
            }
            await onDone();
            await load();
          });
        }}
      >
        {!!rows.length && (
          <fieldset className="checkout-options">
            <legend>Reservas de hoje · horário de São Paulo</legend>
            <div className="checkout-grid">
              {rows.map((r) => {
                const keyUnavailable = keys.some(
                  (key) =>
                    key.roomId === r.roomId && key.status === "CHECKED_OUT",
                );
                const ended = Date.parse(r.endTime) <= now;
                const future = Date.parse(r.startTime) > now;
                const approved = r.status === "APPROVED";
                return (
                  <button
                    type="button"
                    key={r.id}
                    className={
                      "checkout-card" + (selected === r.id ? " selected" : "")
                    }
                    aria-pressed={selected === r.id}
                    disabled={
                      busy || keyUnavailable || ended || future || !approved
                    }
                    onClick={() => {
                      setSelected(r.id);
                      setCheckoutError("");
                    }}
                  >
                    <strong>{roomName(r.roomId)}</strong>
                    <span className="checkout-responsible">
                      <b>{r.requesterName || "Responsável não informado"}</b>
                      <small>
                        {r.requesterRegistration
                          ? `Matrícula/SIAPE: ${r.requesterRegistration}`
                          : "Matrícula/SIAPE não informado"}
                      </small>
                    </span>
                    <Badge value={r.status} />
                    <span>
                      {fmt(r.startTime)} até {fmt(r.endTime)}
                    </span>
                    <small>
                      {!approved
                        ? r.status === "PENDING"
                          ? "Aguardando aprovação"
                          : "Retirada indisponível"
                        : future
                          ? `Retirada a partir de ${fmt(r.startTime)}`
                          : keyUnavailable
                            ? "Chave já retirada"
                            : ended
                              ? "Horário encerrado"
                              : selected === r.id
                                ? "Selecionada para retirada"
                                : "Selecionar esta reserva"}
                    </small>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        {!rows.length && (
          <div className="checkout-empty">
            <strong>Nenhuma reserva prevista para hoje</strong>
            <p>
              As solicitações previstas para hoje aparecem aqui, incluindo as
              futuras e as que aguardam aprovação.
            </p>
          </div>
        )}
        {impediment && (
          <CheckoutNotice
            title={
              state === "FUTURE"
                ? "Ainda não é hora de retirar a chave"
                : state === "ENDED"
                  ? "O horário desta reserva já terminou"
                  : "Esta chave já está em uso"
            }
          >
            {impediment}
          </CheckoutNotice>
        )}
        {checkoutError && (
          <CheckoutNotice title="Não foi possível registrar a retirada" error>
            {checkoutError}
          </CheckoutNotice>
        )}
        {state === "READY" && (
          <p className="muted">
            Reserva em andamento. A retirada pode ser registrada até{" "}
            {fmt(reservation.endTime)} (horário de São Paulo).
          </p>
        )}
        {!!rows.length && (
          <button disabled={busy || state !== "READY"}>
            Registrar retirada
          </button>
        )}
      </form>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => task(load)}
      >
        Atualizar reservas de hoje
      </button>
      {total > 1 && (
        <Pagination page={page} total={total} setPage={setPage} busy={busy} />
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
