import { Snowflake, Flame, ThermometerSun } from 'lucide-react';

// Rediseño enterprise del CRM (ver plan: C:\Users\Admin2\.claude\plans\
// elegant-pondering-babbage.md) -- tablero Kanban de 5 columnas, mapeadas
// al enum real leads.stage (new/qualified/engaged/converted/lost). Todo
// lead entra a "Bandeja de entrada" sin importar el canal; se mueve por
// reclasificación automática de la IA (leadProcessor.js) o arrastrando
// la tarjeta a mano -- la mano del dueño siempre gana
// (leads.stage_manually_set, ver migración 35).
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- constantes compartidas entre el tablero y las
// tarjetas de lead.
export const COLUMNS = [
  { id: 'new',       label: 'Bandeja de entrada', accent: 'bg-slate-400' },
  { id: 'qualified', label: 'Contactados',        accent: 'bg-blue-500' },
  { id: 'lost',      label: 'Fríos',              accent: 'bg-red-400' },
  { id: 'engaged',   label: 'Calientes',          accent: 'bg-emerald-500' },
  { id: 'converted', label: 'Agendó llamada',     accent: 'bg-[#F97316]' },
];
export const VALID_STAGE_IDS = COLUMNS.map(c => c.id);

// Tilde manual por lead — solo visible para tenants de rubro médico/clínica
// (ver PromptWizard.jsx: opción de tipo de negocio 'Clínica/Salud'). Marca
// que ESE paciente puntual necesita el modo accesible completo de ALEX IO
// (mensajes cortos, alto contraste, botones sí/no, texto siempre en vez de
// notas de voz — ver services/inclusiveProfileService.js), para cuando la
// auto-detección por patrones de escritura no lo agarra solo. El
// consultorio no necesita diagnosticar la causa específica (sordera, edad,
// etc.) -- un solo tilde genérico activa todo.
export const MEDICAL_TAG = 'Necesita_Accesibilidad';
export const isMedicalIndustry = (industry = '') =>
  /medic|clinic|salud/i.test(industry || '');

export const TEMP_BADGE = {
  HOT:  { label: 'Caliente', className: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: Flame },
  WARM: { label: 'Tibio',    className: 'bg-amber-50 text-amber-700 border-amber-200', icon: ThermometerSun },
  COLD: { label: 'Frío',     className: 'bg-slate-100 text-slate-500 border-slate-200', icon: Snowflake },
};
