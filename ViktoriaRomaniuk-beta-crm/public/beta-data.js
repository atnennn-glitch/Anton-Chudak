export const STORAGE_KEY = 'viktoria-romaniuk-crm-beta-v1';
export const MINI_COURSES = ['Мінікурс 1', 'Мінікурс 2'];
export const FUNNELS = [...MINI_COURSES, 'Автовеб 1', 'Автовеб 2', 'ВСЛ 1', 'ВСЛ 2'];
export const FUNNEL_CODES = ['m_1', 'm_2', 'avto5', 'avto2', 'vsl_1', 'vsl_2'];
export const EVENT_NAMES = {
  entry: 'Реєстрація в боті / перехід у воронку',
  purchase: 'Покупка мінікурсу',
  signup: 'Реєстрація на автовеб',
  click: 'Клік «Долучитися»',
  visit: 'Відвідування автовебу',
  booking: 'Бронювання основного курсу',
  payment: 'Оплата основного курсу',
};

export function emptyBeta() {
  return {
    version: 1,
    workspace: {deals: [], payments: [], sale_attribution: [], webhook: false},
    contacts: [],
    miniGroups: MINI_COURSES.map(title => ({title, purchases: []})),
    funnelMonths: [],
  };
}

export function readBeta(storage) {
  try {
    const state = JSON.parse(storage.getItem(STORAGE_KEY));
    if (state?.version === 1 && Array.isArray(state.workspace?.deals) &&
        Array.isArray(state.workspace?.payments) && Array.isArray(state.contacts) &&
        Array.isArray(state.miniGroups) && Array.isArray(state.funnelMonths)) {
      return state;
    }
  } catch {}
  return emptyBeta();
}

// Local events use the same IDs, flags, timestamps, sources and journal as the CRM engine.
// No imports, requests, credentials, client records or remote data are included.
export function applyBetaEvent(state, {name, funnel, event, pipeline = 'solo', amount = '', at = new Date().toISOString()}) {
  if (!FUNNELS.includes(funnel) || !Object.hasOwn(EVENT_NAMES, event)) throw new Error('Оберіть воронку та подію.');
  if (!['solo', 'managers', 'owners'].includes(pipeline)) throw new Error('Оберіть пайплайн.');
  name = String(name || '').trim().slice(0, 160);
  if (!name) throw new Error('Вкажіть ім’я демо-клієнта.');
  if (event === 'purchase' && !MINI_COURSES.includes(funnel)) throw new Error('Для покупки оберіть Мінікурс 1 або Мінікурс 2.');
  const cents = Math.round(Number(amount) * 100);
  if (['purchase', 'payment'].includes(event) && (!Number.isFinite(cents) || cents <= 0 || cents > 100000000000)) {
    throw new Error('Вкажіть суму більше нуля.');
  }
  const instant = new Date(at);
  if (!Number.isFinite(instant.valueOf())) throw new Error('Вкажіть дату події.');
  at = instant.toISOString();
  const date = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Kyiv'}).format(instant);
  const time = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(instant);
  const code = FUNNEL_CODES[FUNNELS.indexOf(funnel)];
  let contact = state.contacts.find(row => row.name === name);
  const add = (key, source = code) => {
    contact.flags[key] = true;
    contact.events[key] ||= at;
    contact.eventSources[key] = source;
    if (!contact.journal.some(row => row.key === key && row.source === source && row.at === at)) {
      contact.journal.push({key, at, source, session: '', ...(key === 'web_visit_s' ? {confirmedSoloVisit: true} : {})});
    }
    contact.funnel_tags = [...new Set([...(contact.funnel_tags || '').split(',').filter(Boolean), funnel])].join(',');
  };
  if (!contact) {
    contact = {
      user_id: 'beta-' + crypto.randomUUID(), name, created_at: at,
      first_funnel: code, first_funnel_at: at,
      flags: {}, events: {}, eventSources: {}, identifiers: {}, journal: [],
      contact: '', email: '', smart_sender_tags: '', funnel_tags: '',
    };
    state.contacts.push(contact);
    add('bot_started');
  }
  add(code);
  const solo = pipeline !== 'managers';
  if (event === 'signup') add(solo ? 'web0_book' : 'web1_book');
  if (event === 'click') add(solo ? 'web_click_s' : 'web_click_m');
  if (event === 'visit') {
    add(solo ? 'web_visit_s' : 'web_visit_m');
    if (solo) contact.soloVisitConfirmed = true;
  }
  if (event === 'purchase') {
    const group = state.miniGroups.find(row => row.title === funnel);
    group.purchases.push({
      id: crypto.randomUUID(), name, smart_sender_user_id: contact.user_id,
      email: '', contact: '', topic: funnel, date, time, amount: cents,
    });
  }
  if (event === 'booking' || event === 'payment') {
    let deal = state.workspace.deals.find(row => row.smart_sender_user_id === contact.user_id && row.pipeline === pipeline && row.package === 'Основний курс');
    if (!deal) {
      deal = {
        id: crypto.randomUUID(), revision: 1, kind: 'booking', source: 'booking', pipeline,
        stage: 'reserved', name, smart_sender_user_id: contact.user_id,
        contact: '', email: '', package: 'Основний курс', manager: '', price: 0,
        plan: '', created: date, reserved_on: date, booking_time: time,
        first_entry_funnel: FUNNELS[FUNNEL_CODES.indexOf(contact.first_funnel)],
        funnel_tags: funnel, booking_origin: funnel,
        closed: '', start: '', end: '', due: '', training: 'active', parent: '',
        note: 'Демонстраційний запис',
      };
      state.workspace.deals.push(deal);
    }
    if (event === 'payment') {
      deal.price += cents;
      deal.closed = date;
      deal.stage = 'won';
      deal.plan = 'full';
      state.workspace.payments.push({
        id: crypto.randomUUID(), revision: 1, deal_id: deal.id,
        description: 'Демонстраційна оплата основного курсу',
        amount: cents, date, method: 'manual',
      });
    }
  }
  // Invalidate the contact matching index after any new or changed contact.
  state.contacts = [...state.contacts];
  return state;
}
