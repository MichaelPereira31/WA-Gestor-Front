import { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck, Clock, User, CheckCircle2, AlertCircle, Loader2, ChevronLeft, ChevronRight, Phone, Sparkles, Images, X,
} from 'lucide-react';
import { mediaUrl, type RAppointment, type RAvailableSlot, type RBookingProfessional, type RBookingService, type RPublicBookingInfo } from '@/core';
import { publicBookingApi, PublicBookingError } from '@/web/public-booking-api';

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function toDateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatPhoneInput(raw: string) {
  let d = raw.replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d;
  const cut = d.length === 11 ? 7 : 6;
  const head = `(${d.slice(0, 2)}) ${d.slice(2, cut)}`;
  return d.length > cut ? `${head}-${d.slice(cut)}` : head;
}

function newIdemKey() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function BookingPage({ slug }: { slug: string }) {
  const [info, setInfo] = useState<RPublicBookingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedService, setSelectedService] = useState<RBookingService | null>(null);
  const [selectedProf, setSelectedProf] = useState<string>(''); // '' = qualquer disponível
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string>(() => toDateKey(new Date()));
  const [slots, setSlots] = useState<RAvailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<RAvailableSlot | null>(null);

  const [customerName, setCustomerName] = useState(() => localStorage.getItem('wa_booking_name') ?? '');
  const [customerPhone, setCustomerPhone] = useState(() => localStorage.getItem('wa_booking_phone') ?? '');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState('');
  const [confirmed, setConfirmed] = useState<RAppointment | null>(null);
  const [idemKey, setIdemKey] = useState(newIdemKey);
  const [gallery, setGallery] = useState<{ service: RBookingService; index: number } | null>(null);

  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    publicBookingApi.getInfo(slug)
      .then((res) => {
        if (!alive) return;
        setInfo(res);
        document.title = `${res.business_name || 'Agendamento'} — Agendar horário`;
      })
      .catch((e) => {
        if (!alive) return;
        setError((e as PublicBookingError).message || 'Agenda indisponível.');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [slug]);

  // Carrega horários disponíveis quando serviço, profissional ou data mudam
  useEffect(() => {
    if (!selectedService || !selectedDate) {
      setSlots([]);
      setSelectedSlot(null);
      return;
    }
    let alive = true;
    setSlotsLoading(true);
    setSelectedSlot(null);
    publicBookingApi.getSlots(slug, {
      service_id: selectedService.id,
      date: selectedDate,
      professional_id: selectedProf || undefined,
    })
      .then((list) => { if (alive) setSlots(Array.isArray(list) ? list : []); })
      .catch(() => { if (alive) setSlots([]); })
      .finally(() => { if (alive) setSlotsLoading(false); });
    return () => { alive = false; };
  }, [slug, selectedService, selectedProf, selectedDate]);

  const activeWeekdays = useMemo(() => {
    if (!info) return new Set<number>();
    const prof = selectedProf ? info.professionals.find((p) => p.id === selectedProf) : null;
    const hrs = prof && !prof.use_company_hours ? prof.weekly_hours : info.weekly_hours;
    return new Set(hrs.map((h) => h.weekday));
  }, [info, selectedProf]);

  const calendarDays = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const maxDate = new Date(today);
    maxDate.setDate(maxDate.getDate() + (info?.max_advance_days ?? 60));

    const cells: ({ key: string; day: number; disabled: boolean } | null)[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month, d);
      const disabled = dt < today || dt > maxDate || (activeWeekdays.size > 0 && !activeWeekdays.has(dt.getDay()));
      cells.push({ key: toDateKey(dt), day: d, disabled });
    }
    return cells;
  }, [viewMonth, info?.max_advance_days, activeWeekdays]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedService || !selectedSlot) return;
    const digits = customerPhone.replace(/\D/g, '');
    const fullPhone = digits.length <= 11 ? `55${digits}` : digits;
    if (!customerName.trim() || fullPhone.length < 12) {
      setSubmitErr('Informe seu nome completo e um WhatsApp válido com DDD.');
      return;
    }
    setSubmitting(true);
    setSubmitErr('');
    try {
      const chosenProfId = selectedProf || selectedSlot.professional_ids?.[0] || undefined;
      const appt = await publicBookingApi.createBooking(slug, {
        service_id: selectedService.id,
        professional_id: chosenProfId,
        starts_at: selectedSlot.starts_at,
        customer_name: customerName.trim(),
        customer_phone: fullPhone,
        notes: notes.trim() || undefined,
      }, idemKey);
      try {
        localStorage.setItem('wa_booking_name', customerName.trim());
        localStorage.setItem('wa_booking_phone', customerPhone);
      } catch { /* ignore */ }
      setConfirmed(appt);
      setIdemKey(newIdemKey());
    } catch (err) {
      const be = err as PublicBookingError;
      setSubmitErr(be.message || 'Não foi possível concluir o agendamento.');
      if (be.status === 409) {
        // Horário ocupado: recarrega slots
        setSelectedSlot(null);
        publicBookingApi.getSlots(slug, {
          service_id: selectedService.id,
          date: selectedDate,
          professional_id: selectedProf || undefined,
        }).then((list) => setSlots(Array.isArray(list) ? list : [])).catch(() => {});
      }
    } finally {
      setSubmitting(false);
    }
  };

  const accent = info?.theme_color || '#16A34A';

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-slate-700">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
          <p className="text-sm font-medium">Carregando agenda…</p>
        </div>
      </div>
    );
  }

  if (error || !info) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-6 text-slate-800">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-12 w-12 text-amber-500" />
          <h1 className="mt-4 text-lg font-bold">Agenda indisponível</h1>
          <p className="mt-2 text-sm text-slate-600">{error || 'Este link de agendamento não está ativo.'}</p>
        </div>
      </div>
    );
  }

  if (confirmed) {
    const startDt = new Date(confirmed.starts_at);
    return (
      <div className="h-full overflow-y-auto bg-slate-50 px-4 py-10 text-slate-900">
        <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="mt-4 text-center text-xl font-bold">Agendamento realizado!</h1>
          <p className="mt-1 text-center text-sm text-slate-600">
            Você receberá a confirmação e os lembretes diretamente no seu WhatsApp.
          </p>

          <div className="mt-6 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Serviço</span><span className="font-semibold">{confirmed.service_name}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Data</span><span className="font-semibold">{startDt.toLocaleDateString('pt-BR')}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Horário</span><span className="font-semibold">{startDt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ({confirmed.duration_minutes} min)</span></div>
            {confirmed.professional_name && (
              <div className="flex justify-between"><span className="text-slate-500">Profissional</span><span className="font-semibold">{confirmed.professional_name}</span></div>
            )}
            <div className="flex justify-between"><span className="text-slate-500">Cliente</span><span className="font-semibold">{confirmed.contact_name}</span></div>
          </div>

          <button
            type="button"
            onClick={() => { setConfirmed(null); setSelectedSlot(null); setNotes(''); }}
            className="mt-6 w-full rounded-xl py-3 text-sm font-semibold text-white transition hover:opacity-90"
            style={{ backgroundColor: accent }}
          >
            Fazer outro agendamento
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50 text-slate-900">
      {/* Cabeçalho */}
      <header className="px-4 py-7 text-white" style={{ backgroundColor: accent }}>
        <div className="mx-auto max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-medium text-white/85">
            <CalendarCheck className="h-4 w-4" /> Agendamento Online
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{info.business_name || 'Agende seu horário'}</h1>
          {info.description && <p className="mt-1.5 max-w-xl text-sm text-white/90">{info.description}</p>}
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 pb-16">
        {/* Passo 1: Serviço */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: accent }}>1</span>
            Escolha o serviço
          </h2>
          {info.services.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">Nenhum serviço disponível para agendamento no momento.</p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {info.services.map((svc) => {
                const active = selectedService?.id === svc.id;
                const imgs = svc.images ?? [];
                const cover = imgs[0];
                return (
                  <div
                    key={svc.id}
                    onClick={() => setSelectedService(svc)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedService(svc); } }}
                    className={`flex cursor-pointer flex-col overflow-hidden rounded-xl border text-left transition ${
                      active ? 'border-2 bg-emerald-50/50 shadow-sm' : 'border-slate-200 hover:border-slate-300'
                    }`}
                    style={active ? { borderColor: accent } : undefined}
                  >
                    {cover && (
                      <div className="relative h-36 w-full overflow-hidden bg-slate-100">
                        <img
                          src={mediaUrl(cover.url)}
                          alt={cover.alt_text || svc.name}
                          className="h-full w-full object-cover transition duration-300 hover:scale-105"
                          loading="lazy"
                        />
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setGallery({ service: svc, index: 0 }); }}
                          className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur hover:bg-black/85"
                        >
                          <Images className="h-3 w-3" />
                          {imgs.length > 1 ? `${imgs.length} fotos` : 'Ampliar'}
                        </button>
                      </div>
                    )}
                    <div className="flex flex-1 flex-col p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex items-center gap-2 font-semibold text-slate-900">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: svc.color }} />
                          {svc.name}
                        </span>
                        {svc.price_label && <span className="shrink-0 text-sm font-bold text-emerald-700">{svc.price_label}</span>}
                      </div>
                      {svc.description && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{svc.description}</p>}
                      <div className="mt-auto flex items-center justify-between pt-2.5">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                          <Clock className="h-3.5 w-3.5" /> {svc.duration_minutes} minutos
                        </span>
                        {imgs.length > 1 && (
                          <div className="flex items-center gap-1">
                            {imgs.slice(0, 4).map((im, idx) => (
                              <button
                                key={im.id}
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setGallery({ service: svc, index: idx }); }}
                                className="h-6 w-6 overflow-hidden rounded border border-slate-200 hover:border-slate-400"
                                title="Ver foto"
                              >
                                <img src={mediaUrl(im.url)} alt="" className="h-full w-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Passo 2: Profissional (se houver profissionais cadastrados) */}
        {selectedService && info.professionals.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: accent }}>2</span>
              Escolha o profissional (opcional)
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedProf('')}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  selectedProf === '' ? 'border-2 text-white' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
                style={selectedProf === '' ? { backgroundColor: accent, borderColor: accent } : undefined}
              >
                <Sparkles className="h-3.5 w-3.5" /> Qualquer disponível
              </button>
              {info.professionals.map((p: RBookingProfessional) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProf(p.id)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                    selectedProf === p.id ? 'border-2 text-white' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                  style={selectedProf === p.id ? { backgroundColor: accent, borderColor: accent } : undefined}
                >
                  <User className="h-3.5 w-3.5" />
                  <span>{p.name}</span>
                  {p.role_label && <span className="opacity-75">· {p.role_label}</span>}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Passo 3: Data e Horário */}
        {selectedService && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: accent }}>
                {info.professionals.length > 0 ? '3' : '2'}
              </span>
              Escolha a data e o horário
            </h2>

            <div className="mt-4 grid gap-6 md:grid-cols-2">
              {/* Mini calendário mensal */}
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="mb-3 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
                    className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="text-sm font-bold text-slate-800">
                    {MONTHS_PT[viewMonth.getMonth()]} {viewMonth.getFullYear()}
                  </span>
                  <button
                    type="button"
                    onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
                    className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">
                  {WEEKDAYS_SHORT.map((d) => <span key={d} className="py-1">{d}</span>)}
                </div>
                <div className="mt-1 grid grid-cols-7 gap-1">
                  {calendarDays.map((cell, idx) => {
                    if (!cell) return <span key={`empty-${idx}`} />;
                    const isSel = selectedDate === cell.key;
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        disabled={cell.disabled}
                        onClick={() => setSelectedDate(cell.key)}
                        className={`h-9 rounded-lg text-xs font-semibold transition ${
                          isSel ? 'text-white shadow-sm'
                            : cell.disabled ? 'cursor-not-allowed text-slate-300'
                              : 'text-slate-700 hover:bg-slate-100'
                        }`}
                        style={isSel ? { backgroundColor: accent } : undefined}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Horários livres do dia */}
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  Horários disponíveis em {new Date(`${selectedDate}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
                </p>
                {slotsLoading ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" /> Buscando horários livres…
                  </div>
                ) : slots.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
                    Nenhum horário disponível nesta data. Escolha outro dia no calendário.
                  </p>
                ) : (
                  <div className="mt-3 grid max-h-64 grid-cols-3 gap-2 overflow-y-auto pr-1">
                    {slots.map((sl) => {
                      const isSel = selectedSlot?.starts_at === sl.starts_at;
                      return (
                        <button
                          key={sl.starts_at}
                          type="button"
                          onClick={() => setSelectedSlot(sl)}
                          className={`rounded-xl border py-2 text-xs font-bold transition ${
                            isSel ? 'text-white shadow-sm' : 'border-slate-200 text-slate-700 hover:border-slate-400'
                          }`}
                          style={isSel ? { backgroundColor: accent, borderColor: accent } : undefined}
                        >
                          {sl.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Passo 4: Dados do Cliente & Confirmação */}
        {selectedService && selectedSlot && (
          <form onSubmit={handleConfirm} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: accent }}>
                {info.professionals.length > 0 ? '4' : '3'}
              </span>
              Seus dados para confirmação no WhatsApp
            </h2>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">
                Seu nome *
                <input
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Ex.: Maria Silva"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-emerald-500"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                WhatsApp com DDD *
                <div className="relative mt-1">
                  <Phone className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    required
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(formatPhoneInput(e.target.value))}
                    placeholder="(11) 99999-8888"
                    className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm font-normal text-slate-900 outline-none focus:border-emerald-500"
                  />
                </div>
              </label>
            </div>

            <label className="mt-3 block text-xs font-semibold text-slate-700">
              Observações (opcional)
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Alguma preferência ou informação adicional?"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900 outline-none focus:border-emerald-500"
              />
            </label>

            {submitErr && (
              <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{submitErr}</p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700">
              <div className="flex items-center gap-3">
                {selectedService.images?.[0] && (
                  <img
                    src={mediaUrl(selectedService.images[0].url)}
                    alt={selectedService.name}
                    className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover"
                  />
                )}
                <div>
                  <p className="font-bold text-slate-900">{selectedService.name} · {selectedSlot.label}</p>
                  <p>{new Date(`${selectedDate}T12:00:00`).toLocaleDateString('pt-BR')} · {selectedService.duration_minutes} min{selectedService.price_label ? ` · ${selectedService.price_label}` : ''}</p>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: accent }}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirmar agendamento
              </button>
            </div>
          </form>
        )}
      </main>

      {/* Galeria de fotos do serviço */}
      {gallery && gallery.service.images && gallery.service.images.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setGallery(null)}
        >
          <div
            className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">{gallery.service.name}</p>
                <p className="text-xs text-slate-500">
                  Foto {gallery.index + 1} de {gallery.service.images.length}
                  {gallery.service.price_label ? ` · ${gallery.service.price_label}` : ''} · {gallery.service.duration_minutes} min
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGallery(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative flex items-center justify-center bg-slate-950">
              <img
                src={mediaUrl(gallery.service.images[gallery.index].url)}
                alt={gallery.service.images[gallery.index].alt_text || gallery.service.name}
                className="max-h-[60vh] w-full object-contain"
              />
              {gallery.service.images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setGallery((g) => g ? { ...g, index: (g.index - 1 + g.service.images!.length) % g.service.images!.length } : null)}
                    className="absolute left-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setGallery((g) => g ? { ...g, index: (g.index + 1) % g.service.images!.length } : null)}
                    className="absolute right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {gallery.service.description && (
              <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-600">{gallery.service.description}</p>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
              <div className="flex gap-1.5 overflow-x-auto">
                {gallery.service.images.map((im, idx) => (
                  <button
                    key={im.id}
                    type="button"
                    onClick={() => setGallery((g) => g ? { ...g, index: idx } : null)}
                    className={`h-11 w-11 shrink-0 overflow-hidden rounded-lg border-2 ${idx === gallery.index ? 'border-emerald-600' : 'border-transparent opacity-70 hover:opacity-100'}`}
                  >
                    <img src={mediaUrl(im.url)} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => { setSelectedService(gallery.service); setGallery(null); }}
                className="shrink-0 rounded-xl px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                style={{ backgroundColor: accent }}
              >
                Selecionar serviço
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
