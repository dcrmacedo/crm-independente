import { describe, expect, it } from 'vitest';
import {
  EMPTY_TASK_FORM, isOverdue, taskToForm, toLocalInput, toTaskRow, todayRange, validateDuration, validateReminder,
  validateTaskForm, validateTitle, type Task,
} from './tasks';

const base = { ...EMPTY_TASK_FORM, title: 'Ligar para o cliente' };

describe('tarefas: validações', () => {
  it('título entre 3 e 160 caracteres, sem espaços nas pontas', () => {
    expect(validateTitle('ab')).toMatch(/3 caracteres/);
    expect(validateTitle('   ab   ')).toMatch(/3 caracteres/);
    expect(validateTitle('abc')).toBeNull();
    expect(validateTitle('x'.repeat(161))).toMatch(/160/);
  });

  it('lembrete exige prazo e não pode ser depois do prazo', () => {
    expect(validateReminder('2026-12-20T10:00', '')).toMatch(/Defina um prazo/);
    expect(validateReminder('2026-12-20T11:00', '2026-12-20T10:00')).toMatch(/não pode ser depois/);
    expect(validateReminder('2026-12-20T09:00', '2026-12-20T10:00')).toBeNull();
    expect(validateReminder('', '')).toBeNull();
  });

  it('duração de 5 a 1440 minutos, opcional', () => {
    expect(validateDuration('')).toBeNull();
    expect(validateDuration('4')).toMatch(/5 a 1440/);
    expect(validateDuration('1441')).toMatch(/5 a 1440/);
    expect(validateDuration('30')).toBeNull();
    expect(validateDuration('12.5')).toMatch(/5 a 1440/);
  });

  it('formulário completo reporta só os campos com erro', () => {
    expect(validateTaskForm(base)).toEqual({});
    const errs = validateTaskForm({ ...base, title: '', reminder_at: '2026-12-20T10:00' });
    expect(Object.keys(errs).sort()).toEqual(['reminder_at', 'title'].sort());
  });
});

describe('tarefas: payload', () => {
  it('não envia situação, origem nem datas controladas pelo banco', () => {
    const row = toTaskRow({ ...base, due_at: '2026-12-20T10:00' });
    expect(row).not.toHaveProperty('state');
    expect(row).not.toHaveProperty('status');
    expect(row).not.toHaveProperty('origin');
    expect(row).not.toHaveProperty('completed_at');
    expect(row.due_at).toBe(new Date('2026-12-20T10:00').toISOString());
  });

  it('vínculos vazios viram null e duração vira número', () => {
    const row = toTaskRow({ ...base, duration_minutes: '45', company_id: '' });
    expect(row.duration_minutes).toBe(45);
    expect(row.company_id).toBeNull();
    expect(row.due_at).toBeNull();
  });

  it('ida e volta do formulário preserva o prazo em hora local', () => {
    const task = {
      id: '1', title: 'T', description: null, task_type: 'retorno', priority: 'media', state: 'pendente', status: 'active',
      due_at: new Date(2026, 11, 20, 14, 30).toISOString(), reminder_at: null, duration_minutes: 30, owner_user_id: null,
      company_id: null, contact_id: null, opportunity_id: null, ticket_id: null, origin: 'manual', completed_at: null,
      created_at: '', updated_at: '',
    } as Task;
    const form = taskToForm(task);
    expect(form.due_at).toBe('2026-12-20T14:30');
    expect(form.duration_minutes).toBe('30');
    expect(toLocalInput(task.due_at as string)).toBe('2026-12-20T14:30');
  });
});

describe('tarefas: atraso e visão de hoje', () => {
  const now = new Date(2026, 11, 13, 12, 0);
  it('atrasada é pendente, ativa e com prazo passado', () => {
    const past = new Date(2026, 11, 13, 9, 0).toISOString();
    const future = new Date(2026, 11, 13, 18, 0).toISOString();
    expect(isOverdue({ state: 'pendente', status: 'active', due_at: past }, now)).toBe(true);
    expect(isOverdue({ state: 'pendente', status: 'active', due_at: future }, now)).toBe(false);
    expect(isOverdue({ state: 'concluida', status: 'active', due_at: past }, now)).toBe(false);
    expect(isOverdue({ state: 'pendente', status: 'inactive', due_at: past }, now)).toBe(false);
    expect(isOverdue({ state: 'pendente', status: 'active', due_at: null }, now)).toBe(false);
  });

  it('intervalo de hoje começa à meia-noite local e dura 24 horas', () => {
    const r = todayRange(now);
    const start = new Date(r.start);
    const end = new Date(r.end);
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(new Date(new Date(2026, 11, 13, 9, 0).toISOString()).getTime()).toBeGreaterThanOrEqual(start.getTime());
  });
});
