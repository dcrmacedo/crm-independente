import { describe, expect, it } from 'vitest';
import {
  actionsForTrigger, emptyFlow, fieldsForTrigger, flowToForm, parseSimulationPayload, toFlowRow, validateFlow, type FlowForm,
} from './flows';

const UUID = '00000000-0000-0000-0000-00000000a005';

function flow(over: Partial<FlowForm> = {}): FlowForm {
  return {
    ...emptyFlow(),
    name: 'Fluxo de teste',
    actions: [{ type: 'create_task', title: 'Preparar proposta', task_type: 'proposta', priority: 'alta', due_in_hours: 24 }],
    ...over,
  };
}

describe('automações: campos e ações por gatilho (espelho do banco)', () => {
  it('campos de oportunidade, chamado e tarefa são os da migration', () => {
    expect(fieldsForTrigger('opportunity_won')).toContain('stage_id');
    expect(fieldsForTrigger('ticket_created')).toContain('priority');
    expect(fieldsForTrigger('ticket_created')).not.toContain('stage_id');
    expect(fieldsForTrigger('task_completed')).toEqual(['priority', 'task_type', 'owner_user_id']);
  });

  it('ações por módulo: prioridade só em chamado, responsável não em tarefa', () => {
    expect(actionsForTrigger('ticket_state_changed')).toEqual(['create_task', 'set_owner', 'set_ticket_priority']);
    expect(actionsForTrigger('opportunity_won')).toEqual(['create_task', 'set_owner']);
    expect(actionsForTrigger('task_completed')).toEqual(['create_task']);
  });
});

describe('automações: validação do formulário', () => {
  it('fluxo válido não tem erros', () => {
    expect(validateFlow(flow())).toEqual({});
  });

  it('nome e descrição com limites', () => {
    expect(validateFlow(flow({ name: 'ab' })).name).toMatch(/3 a 120/);
    expect(validateFlow(flow({ description: 'x'.repeat(501) })).description).toMatch(/500/);
  });

  it('no máximo cinco condições', () => {
    const cond = { field: 'priority', op: 'eq' as const, value: 'alta' };
    expect(validateFlow(flow({ trigger_type: 'ticket_created', conditions: Array(6).fill(cond) })).conditions).toMatch(/5 condições/);
  });

  it('campo de condição precisa pertencer ao gatilho', () => {
    const f = flow({ trigger_type: 'ticket_created', conditions: [{ field: 'stage_id', op: 'eq', value: 'x' }] });
    expect(validateFlow(f).conditions).toMatch(/não serve para este gatilho/);
  });

  it('comparação de maior/menor só para valor e probabilidade, com número', () => {
    const notNumeric = flow({ trigger_type: 'opportunity_won', conditions: [{ field: 'source', op: 'gt', value: '5' }] });
    expect(validateFlow(notNumeric).conditions).toMatch(/valor e probabilidade/);
    const badNumber = flow({ trigger_type: 'opportunity_won', conditions: [{ field: 'value', op: 'gt', value: 'abc' }] });
    expect(validateFlow(badNumber).conditions).toMatch(/número/);
    const ok = flow({ trigger_type: 'opportunity_won', conditions: [{ field: 'value', op: 'gt', value: '1500.50' }] });
    expect(validateFlow(ok).conditions).toBeUndefined();
  });

  it('condições de vazio/preenchido dispensam valor', () => {
    const f = flow({ trigger_type: 'ticket_created', conditions: [{ field: 'owner_user_id', op: 'empty', value: '' }] });
    expect(validateFlow(f).conditions).toBeUndefined();
  });

  it('ação não aplicável ao gatilho é recusada', () => {
    const f = flow({ trigger_type: 'task_completed', actions: [{ type: 'set_owner', user_id: UUID }] });
    expect(validateFlow(f).actions).toMatch(/não se aplica/);
  });

  it('prazo da tarefa de 0 a 8760 horas', () => {
    const big = flow({ actions: [{ type: 'create_task', title: 'Tarefa válida', due_in_hours: 9000 }] });
    expect(validateFlow(big).actions).toMatch(/0 a 8760/);
    const ok = flow({ actions: [{ type: 'create_task', title: 'Tarefa válida', due_in_hours: 0 }] });
    expect(validateFlow(ok).actions).toBeUndefined();
  });

  it('responsável precisa ser um identificador válido; prioridade de chamado precisa estar na lista', () => {
    const noUser = flow({ trigger_type: 'opportunity_won', actions: [{ type: 'set_owner', user_id: 'x' }] });
    expect(validateFlow(noUser).actions).toMatch(/responsável/);
    const badPriority = flow({ trigger_type: 'ticket_created', actions: [{ type: 'set_ticket_priority', priority: 'nenhuma' }] });
    expect(validateFlow(badPriority).actions).toMatch(/prioridade/);
  });

  it('entre uma e cinco ações', () => {
    expect(validateFlow(flow({ actions: [] })).actions).toMatch(/1 a 5/);
    expect(validateFlow(flow({ actions: Array(6).fill({ type: 'create_task', title: 'Tarefa válida' }) })).actions).toMatch(/1 a 5/);
  });
});

describe('automações: payload e conversão', () => {
  it('payload de salvamento não inclui estado, versão nem status', () => {
    const row = toFlowRow(flow({ trigger_type: 'opportunity_won' }));
    expect(row).not.toHaveProperty('flow_status');
    expect(row).not.toHaveProperty('version');
    expect(row).not.toHaveProperty('status');
    expect(row.trigger_type).toBe('opportunity_won');
  });

  it('condição de vazio não envia valor', () => {
    const row = toFlowRow(flow({ trigger_type: 'ticket_created', conditions: [{ field: 'owner_user_id', op: 'filled', value: 'ignorado' }] }));
    expect(row.conditions[0]).toEqual({ field: 'owner_user_id', op: 'filled' });
  });

  it('ação de prazo ausente não envia due_in_hours', () => {
    const row = toFlowRow(flow({ actions: [{ type: 'create_task', title: 'Sem prazo', due_in_hours: null }] }));
    expect(row.actions[0]).not.toHaveProperty('due_in_hours');
  });

  it('ida e volta do fluxo salvo preserva condições e ações', () => {
    const saved = flow({ trigger_type: 'ticket_created', conditions: [{ field: 'priority', op: 'eq', value: 'urgente' }], actions: [{ type: 'set_ticket_priority', priority: 'alta' }] });
    const row = toFlowRow(saved);
    const back = flowToForm({
      id: '1', name: row.name, description: null, trigger_type: row.trigger_type, conditions: row.conditions as never,
      actions: row.actions as never, flow_status: 'rascunho', version: 1, status: 'active', created_at: '', updated_at: '',
    });
    expect(back.conditions).toEqual([{ field: 'priority', op: 'eq', value: 'urgente' }]);
    expect(back.actions[0].type).toBe('set_ticket_priority');
  });
});

describe('automações: simulação', () => {
  it('exemplo vazio vira objeto vazio', () => {
    expect(parseSimulationPayload('   ')).toEqual({ ok: true, value: {} });
  });
  it('recusa JSON inválido e listas', () => {
    expect(parseSimulationPayload('{ruim').ok).toBe(false);
    expect(parseSimulationPayload('[1,2]').ok).toBe(false);
  });
  it('aceita objeto JSON', () => {
    expect(parseSimulationPayload('{"stage_id":"abc"}')).toEqual({ ok: true, value: { stage_id: 'abc' } });
  });
});
