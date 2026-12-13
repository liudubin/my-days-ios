import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import './style.css';
import { locale, t, unit } from './i18n.js';
import { play, sound } from './sound.js';
import { useSaved } from './saved.js';

const KEY = 'days.v1';
const PICK_KEY = 'days.front';
const COLORS = ['#4F6BFF', '#FF6B4A', '#F59E0B', '#10B981', '#8B5CF6', '#0EA5B7'];
const COLOR_NAMES = { '#4F6BFF': '蓝', '#FF6B4A': '橙', '#F59E0B': '琥珀', '#10B981': '绿', '#8B5CF6': '紫', '#0EA5B7': '青' };

/// The colour the card's own words are written in: white on a dark tone, a deep ink on a light one.
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const lightTone = (hex) => luminance(hex) > 0.25;
/// The colour in a picker's terms: hue 0–360, saturation and brightness 0–1.
const hexToHsv = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
};
const hsvToHex = (h, s, v) => {
  const i = Math.floor(h / 60) % 6, f = h / 60 - Math.floor(h / 60);
  const [p, q, t] = [v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)];
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
  return '#' + [r, g, b].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
};
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/// A picker drawn in the page itself: a square for saturation and brightness over a rainbow strip for hue.
/// The native <input type="color"> stays silent inside both WebViews, so nothing here depends on it.
function Picker({ color, onChange }) {
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const area = useRef(null);
  // A swatch chosen above moves the dot here too; our own drags come back as the same hex and are left alone.
  useEffect(() => {
    const next = hexToHsv(color);
    if (hsvToHex(next.h, next.s, next.v) !== hsvToHex(hsv.h, hsv.s, hsv.v)) setHsv(next);
  }, [color]);
  const emit = (next) => {
    setHsv(next);
    onChange(hsvToHex(next.h, next.s, next.v));
  };
  const pickArea = (e) => {
    const box = area.current.getBoundingClientRect();
    emit({ ...hsv, s: clamp01((e.clientX - box.left) / box.width), v: 1 - clamp01((e.clientY - box.top) / box.height) });
  };
  const down = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pickArea(e);
  };
  const move = (e) => { if (e.buttons) pickArea(e); };
  const hue = `hsl(${hsv.h}, 100%, 50%)`;
  const now = hsvToHex(hsv.h, hsv.s, hsv.v);
  return (
    <div className="picker">
      <div className="sv" ref={area} style={{ '--h': hue }} onPointerDown={down} onPointerMove={move} role="slider"
        aria-label={`${t.color} ${t.custom}`} aria-valuetext={now}>
        <i className="sv-dot" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: now }} />
      </div>
      <input className="hue" type="range" min="0" max="360" step="1" value={hsv.h} style={{ '--h': hue }}
        aria-label={t.color} onChange={(e) => emit({ ...hsv, h: +e.target.value })} />
      <div className="picker-hex">{now.toUpperCase()}</div>
    </div>
  );
}

const toneVars = (color) => ({
  '--tone': color,
  '--on-tone': lightTone(color) ? 'color-mix(in srgb, var(--tone) 30%, #17171a)' : '#fff',
  '--on-tone-shadow': lightTone(color) ? 'rgba(255, 255, 255, 0.35)' : 'rgba(0, 0, 0, 0.14)',
  '--leaf-shade': lightTone(color) ? 'rgba(255, 255, 255, 0.38)' : 'rgba(0, 0, 0, 0.16)',
});
const DAY = 86400000;

/// The phone's side of the app, where Fish Pocket offers it: nothing happens elsewhere.
const fp = window.fishpocket;
const can = (method) => !!(fp && fp.canUse && fp.canUse(method));

const today = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};
const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const parse = (text) => {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/// Days from today: positive ahead, negative behind.
const offset = (event) => Math.round((parse(event.date) - today()) / DAY);

const longDate = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
const monthName = new Intl.DateTimeFormat(locale, { month: 'short' });

function seed() {
  const now = today();
  const saturday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((6 - now.getDay() + 7) % 7));
  return [
    { id: 'new-year', title: t.seedNewYear, date: `${now.getFullYear() + 1}-01-01`, color: COLORS[0] },
    { id: 'weekend', title: t.seedWeekend, date: iso(saturday), color: COLORS[1] },
    { id: 'this-year', title: t.seedThisYear, date: `${now.getFullYear()}-01-01`, color: COLORS[3] },
  ];
}

/// What an earlier version saved still opens: a date that repeated every year becomes its next one.
function read(saved) {
  try {
    if (Array.isArray(saved)) {
      return saved.filter((event) => event && event.id && event.date).map(({ id, title, date, color, yearly }) => {
        if (yearly) {
          const now = today();
          const day = parse(date);
          const next = new Date(now.getFullYear(), day.getMonth(), day.getDate());
          if (next < now) next.setFullYear(now.getFullYear() + 1);
          date = iso(next);
        }
        return { id: String(id), title: title || '', date, color: color || COLORS[0], yearly: !!yearly };
      });
    }
  } catch {}
  return seed();
}

/// A change the page animates between: the card in front and the rows trade places.
function morph(change) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduced) return change();
  document.startViewTransition(() => flushSync(change));
}

export default function App() {
  const [events, setEvents, ready] = useSaved(KEY, read);
  return ready ? <Board events={events} setEvents={setEvents} /> : null;
}

function Board({ events, setEvents }) {
  // The first time, the new year: a count worth a large card.
  const [front, setFront] = useState(() => localStorage.getItem(PICK_KEY) || 'new-year');
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    if (front) localStorage.setItem(PICK_KEY, front);
  }, [front]);

  // Ahead soonest first, then behind most recent first.
  const sorted = useMemo(() => {
    return [...events].sort((a, b) => {
      const x = offset(a), y = offset(b);
      if ((x >= 0) !== (y >= 0)) return x >= 0 ? -1 : 1;
      return Math.abs(x) - Math.abs(y);
    });
  }, [events]);
  const hero = sorted.find((event) => event.id === front) || sorted.find((event) => offset(event) > 0) || sorted[0];
  const rest = sorted.filter((event) => event !== hero);

  const save = (event) => {
    setEditing(null);
    play('save');
    morph(() => {
      setEvents((list) => [...list.filter((item) => item.id !== event.id), event]);
      setFront(event.id);
    });
  };
  const remove = (id) => {
    setEditing(null);
    play('remove');
    morph(() => setEvents((list) => list.filter((item) => item.id !== id)));
  };
  const nextColor = () => COLORS.find((color) => !events.some((event) => event.color === color)) || COLORS[events.length % COLORS.length];

  // 到日子那天早上提醒。列表一变就把今天和以后的日子交给系统排；通知权限要用户手势才弹，
  // 所以第一次点屏幕时再同步一次——没授权时原生什么都不排，不报错。
  const syncNotifications = useCallback((interactive) => {
    if (!fp || !fp.notifications || !fp.canUse || !fp.canUse('notifications.sync')) return;
    const dates = events
      .filter((event) => offset(event) >= 0)
      .map((event) => ({ id: event.id, title: event.title, date: event.date, today: t.today }));
    fp.notifications.sync(dates, interactive).catch(() => {});
  }, [events]);
  useEffect(() => { syncNotifications(false); }, [syncNotifications]);
  useEffect(() => {
    const once = () => syncNotifications(true);
    addEventListener('pointerdown', once, { once: true, passive: true });
    return () => removeEventListener('pointerdown', once);
  }, [syncNotifications]);

  return (
    <main className="page" style={{ '--tone': hero?.color }}>
      {hero ? (
        <Hero key={hero.id} event={hero} onEdit={() => setEditing(hero)} />
      ) : (
        <div className="empty">
          <span className="empty-leaf" aria-hidden="true"><b>?</b></span>
          <p>{t.empty}</p>
        </div>
      )}

      {rest.length > 0 && (
        <ul className="rows">
          {rest.map((event) => (
            <li key={event.id}>
              <Row event={event} onPick={() => {
                play('swap');
                morph(() => setFront(event.id));
              }} />
            </li>
          ))}
        </ul>
      )}

      <SoundSwitch />

      <button className="add" onClick={() => setEditing({ color: nextColor() })}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" /></svg>
        {t.add}
      </button>

      {editing && <Editor event={editing} onSave={save} onRemove={remove} onClose={() => setEditing(null)} />}
    </main>
  );
}

/// Sound on or off, beside the add button.
function SoundSwitch() {
  const [on, setOn] = useState(sound.on);
  const flip = () => {
    sound.set(!on);
    setOn(!on);
    play('toggle');
  };
  return (
    <button className="sound" onClick={flip} aria-label={on ? t.soundOff : t.soundOn} aria-pressed={on}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        {on ? (
          <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.6a7.6 7.6 0 0 1 0 10.8" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        ) : (
          <path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        )}
      </svg>
    </button>
  );
}

/// The number, run up from zero when the card comes to the front. It clicks as it turns, like a
/// flip counter slowing down, and chimes when it lands.
function useCountUp(value) {
  const [shown, setShown] = useState(() => (matchMedia('(prefers-reduced-motion: reduce)').matches ? value : 0));
  useEffect(() => {
    if (value === 0) {
      setShown(0);
      play('today');
      return;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      play('land');
      return;
    }
    const started = performance.now();
    const length = Math.min(900, 380 + value * 6);
    let frame;
    let last = 0;
    let clicked = 0;
    const step = (now) => {
      const progress = Math.min(1, (now - started) / length);
      const number = Math.round(value * (1 - Math.pow(1 - progress, 4)));
      setShown(number);
      // At most one click a frame or two: a long run would otherwise buzz.
      if (number !== last && now - clicked > 45) {
        play('tick', progress);
        clicked = now;
      }
      last = number;
      if (progress < 1) frame = requestAnimationFrame(step);
      else play('land');
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

/// What a card says about its day, the same on the front card and in the editor's preview.
function Count({ days, number }) {
  if (days === 0) return <span className="count-today">{t.today}</span>;
  return (
    <>
      <span className="count-lead">{days > 0 ? t.future : t.past}</span>
      <span className="count-number">
        <b>{number ?? Math.abs(days)}</b>
        <span>{unit(Math.abs(days))}</span>
      </span>
    </>
  );
}

/// The day in front: its count, large, on a card of its own colour.
function Hero({ event, onEdit }) {
  const days = offset(event);
  const number = useCountUp(Math.abs(days));
  return (
    <section className="hero" style={{ ...toneVars(event.color), viewTransitionName: `day-${event.id}` }}>
      <span className="hero-rings" aria-hidden="true" />
      <header className="hero-head">
        <h1>{event.title}</h1>
        <button className="hero-edit" onClick={onEdit} aria-label={t.editTitle}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" fill="none" /></svg>
        </button>
      </header>
      <div className="hero-count">
        <Count days={days} number={number} />
      </div>
      <p className="hero-date">{longDate.format(parse(event.date))}</p>
    </section>
  );
}

/// A day waiting below: tap it and it comes to the front.
function Row({ event, onPick }) {
  const days = offset(event);
  const date = parse(event.date);
  return (
    <button className="row" style={{ ...toneVars(event.color), viewTransitionName: `day-${event.id}` }} onClick={onPick}>
      <span className="leaf" aria-hidden="true">
        <i>{monthName.format(date)}</i>
        <b>{date.getDate()}</b>
      </span>
      <span className="row-title">{event.title}</span>
      <span className="row-count">
        {days === 0 ? (
          <b>{t.todayShort}</b>
        ) : (
          <>
            <b>{Math.abs(days)}</b>
            <span>{t.rel(Math.abs(days), days > 0)}</span>
          </>
        )}
      </span>
    </button>
  );
}

/// A sheet from the bottom, with the card as it will look. It can be pulled down to close.
function Editor({ event, onSave, onRemove, onClose }) {
  const isNew = !event.id;
  const [title, setTitle] = useState(event.title || '');
  const [date, setDate] = useState(event.date || iso(today()));
  // 卡片的样子由人定：颜色自己挑，生日纪念日可以每年重复。
  const [color, setColor] = useState(event.color || COLORS[0]);
  const [yearly, setYearly] = useState(!!event.yearly);
  const [picking, setPicking] = useState(false);
  const [shown, setShown] = useState(false);
  const [pull, setPull] = useState(0);
  const [sure, setSure] = useState(false);
  const [found, setFound] = useState(null);
  const [note, setNote] = useState('');
  const grab = useRef(null);

  // 从日历里挑: the year ahead in the user's calendars, one row per event.
  const browse = async () => {
    setNote('');
    try {
      const from = today();
      const list = await fp.calendar.getEvents({ from, to: new Date(from.getTime() + 366 * DAY) });
      const seen = new Set();
      const rows = list
        .map((item) => ({ title: (item.title || '').trim(), date: iso(new Date(item.start)) }))
        .filter((item) => item.title && !seen.has(item.title + item.date) && seen.add(item.title + item.date));
      setFound(rows);
      if (!rows.length) setNote(t.calendarEmpty);
    } catch (error) {
      setNote(error && error.code === 'denied' ? t.calendarDenied : t.calendarFailed);
    }
  };
  const take = (item) => {
    play('swap');
    setTitle(item.title.slice(0, 30));
    setDate(item.date);
    setFound(null);
  };
  // 加到日历: the day as an all-day event, in the system's editor.
  const file = async () => {
    setNote('');
    try {
      const added = await fp.calendar.addEvent({ title: title.trim() || event.title, start: parse(date), allDay: true });
      if (added) setNote(t.filed);
    } catch (error) {
      setNote(t.calendarFailed);
    }
  };

  useEffect(() => {
    play('open');
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 3000);
    return () => clearTimeout(timer);
  }, [sure]);

  // Out the way it came in, then gone.
  const leave = (then) => {
    setShown(false);
    setTimeout(then, 260);
  };
  const close = () => {
    play('close');
    leave(onClose);
  };

  const valid = title.trim() && date;
  const submit = (e) => {
    e.preventDefault();
    if (!valid) return;
    const saved = { id: event.id || String(Date.now()), title: title.trim(), date, color, yearly };
    leave(() => onSave(saved));
  };

  const down = (e) => {
    grab.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (grab.current != null) setPull(Math.max(0, e.clientY - grab.current));
  };
  const up = () => {
    if (grab.current == null) return;
    grab.current = null;
    if (pull > 90) close();
    setPull(0);
  };

  const days = date ? offset({ date }) : 0;

  return (
    <div className={`sheet-backdrop${shown ? ' shown' : ''}`} onClick={close}>
      <form
        className={`sheet${pull ? ' pulled' : ''}`}
        style={pull ? { transform: `translateY(${pull}px)` } : undefined}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="sheet-grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span />
        </div>
        <header className="sheet-bar">
          <button type="button" className="link" onClick={close}>{t.cancel}</button>
          <strong>{isNew ? t.newTitle : t.editTitle}</strong>
          <button type="submit" className="link strong" disabled={!valid}>{t.save}</button>
        </header>

        <div className="preview" style={toneVars(color)} aria-hidden="true">
          <span className="hero-rings" />
          <span className="preview-title">{title.trim() || t.namePlaceholder}</span>
          <span className="preview-count"><Count days={days} /></span>
        </div>

        <div className="group" style={{ '--tone': color }}>
          <label className="field">
            <span>{t.name}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.namePlaceholder} maxLength={30} enterKeyHint="done" />
          </label>
          <label className="field">
            <span>{t.date}</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="field switch-field">
            <span>{t.yearly}</span>
            <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />
            <i className="switch" aria-hidden="true" />
          </label>
        </div>

        <div className="colors" role="group" aria-label={t.color}>
          {COLORS.map((tone) => (
            <button type="button" key={tone} className="swatch" style={{ '--c': tone }} aria-pressed={color === tone}
              aria-label={`${t.color} ${COLOR_NAMES[tone] || ''}`.trim()} onClick={() => setColor(tone)} />
          ))}
          <button type="button" className={`swatch custom${COLORS.includes(color) ? '' : ' picked'}`}
            style={COLORS.includes(color) ? undefined : { '--c': color }} aria-pressed={picking || !COLORS.includes(color)}
            aria-expanded={picking} aria-label={`${t.color} ${t.custom}`} onClick={() => setPicking(!picking)} />
        </div>
        {picking && <Picker color={color} onChange={setColor} />}

        {isNew && can('calendar.getEvents') && (
          found && found.length ? (
            <div className="group found">
              {found.map((item) => (
                <button type="button" key={item.title + item.date} className="found-row" onClick={() => take(item)}>
                  <span>{item.title}</span>
                  <i>{longDate.format(parse(item.date))}</i>
                </button>
              ))}
            </div>
          ) : (
            <button type="button" className="calendar-link" onClick={browse}>{t.fromCalendar}</button>
          )
        )}
        {!isNew && can('calendar.addEvent') && (
          <button type="button" className="calendar-link" onClick={file}>{t.addToCalendar}</button>
        )}
        {note && <p className="calendar-note">{note}</p>}

        {!isNew && (
          <button type="button" className={`remove${sure ? ' sure' : ''}`} onClick={() => {
              if (sure) return leave(() => onRemove(event.id));
              play('arm');
              setSure(true);
            }}>
            {sure ? t.removeSure : t.remove}
          </button>
        )}
      </form>
    </div>
  );
}
