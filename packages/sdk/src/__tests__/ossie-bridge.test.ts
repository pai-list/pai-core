import { describe, expect, it } from 'vitest';
import { OssieBridge } from '../ossie-bridge';
import type { OssieSemanticModel } from '../ossie-bridge';

describe('OssieBridge', () => {
  const sampleModel: OssieSemanticModel = {
    name: 'sales_analytics',
    description: 'Sales and customer analytics model for AI agents',
    ai_context: {
      instructions: 'Use this model for sales analysis and customer insights',
      domain: 'ecommerce_finance',
      kya_attestation_required: true,
      iqra_conscience_policy: 'Do not expose raw PII during aggregations',
    },
    datasets: [
      {
        name: 'fact_orders',
        source: 'database.analytics.fact_orders',
        primary_key: ['order_id'],
        fields: [
          { name: 'order_id', type: 'string', description: 'Unique order identifier' },
          { name: 'amount', type: 'numeric', description: 'Order total amount USD' },
        ],
      },
      {
        name: 'dim_customers',
        source: 'database.analytics.dim_customers',
        primary_key: ['customer_id'],
      },
    ],
    metrics: [
      {
        name: 'total_revenue',
        description: 'Sum of order amounts',
        expression: 'SUM(fact_orders.amount)',
        dialect: 'ANSI_SQL',
      },
    ],
    custom_extensions: [
      {
        vendor_name: 'AxiomID',
        data: '{"agent_trust_level": 3, "did_required": true}',
      },
    ],
  };

  it('validates an Apache OSSIE v0.2.0 semantic model and bridges capability descriptor', () => {
    const bridge = new OssieBridge();
    const res = bridge.validateAndBridge(sampleModel);

    expect(res.valid).toBe(true);
    expect(res.modelName).toBe('sales_analytics');
    expect(res.datasetCount).toBe(2);
    expect(res.metricCount).toBe(1);
    expect(res.agentCapabilityDescriptor).toEqual({
      type: 'semantic_model',
      name: 'sales_analytics',
      protocol: 'apache-ossie-v0.2.0',
      aiContext: sampleModel.ai_context,
    });
  });

  it('defaults metricCount to 0 and aiContext to empty object when omitted', () => {
    const bridge = new OssieBridge();
    const res = bridge.validateAndBridge({ name: 'minimal_model', datasets: [] });

    expect(res.valid).toBe(true);
    expect(res.datasetCount).toBe(0);
    expect(res.metricCount).toBe(0);
    expect(res.agentCapabilityDescriptor.aiContext).toEqual({});
  });

  it('throws when name or datasets are missing', () => {
    const bridge = new OssieBridge();
    expect(() =>
      bridge.validateAndBridge({ name: '', datasets: [] })
    ).toThrow(/Missing required 'name'/);
    expect(() =>
      bridge.validateAndBridge({
        name: 'broken',
        datasets: null as unknown as OssieSemanticModel['datasets'],
      })
    ).toThrow(/Missing required 'datasets'/);
  });
});
