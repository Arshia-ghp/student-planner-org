import { describe, expect, it } from 'vitest'
import {
  PRODUCT_FEATURE_CATALOG,
  getProductFeature,
  getProductFeaturesByRole,
  getProductFeaturesByStatus
} from '../../src/product/featureCatalog.js'

describe('NavaNote product feature catalogue', () => {
  it('uses unique, stable feature identifiers', () => {
    const ids = PRODUCT_FEATURE_CATALOG.map(feature => feature.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps essential offline planner functions in the core category', () => {
    for (const id of [
      'planner.tasks',
      'planner.weekly-schedule',
      'planner.deadlines',
      'storage.offline',
      'storage.backup-restore'
    ] as const) {
      expect(getProductFeature(id)?.commercialRole).toBe('core')
    }
  })

  it('records direct sales and marketplace distribution as separate optional capabilities', () => {
    expect(getProductFeature('sales.demo-mode')?.commercialRole).toBe('distribution_option')
    expect(getProductFeature('licensing.manual-activation')?.commercialRole).toBe('distribution_option')
    expect(getProductFeature('billing.marketplace')?.commercialRole).toBe('distribution_option')
  })

  it('does not pretend that production cloud sync is already deployed', () => {
    expect(getProductFeature('sync.navanote-cloud')).toMatchObject({
      implementation: 'foundation_ready',
      commercialRole: 'infrastructure_dependent'
    })
  })

  it('keeps Premium classification as a candidate rather than an enabled paywall', () => {
    expect(getProductFeature('appearance.custom-palette')?.commercialRole).toBe('premium_candidate')
    expect(getProductFeaturesByRole('premium_candidate').length).toBeGreaterThan(0)
    expect(getProductFeature('appearance.custom-palette')?.implementation).toBe('implemented')
  })

  it('groups implemented and planned work without inventing missing capabilities', () => {
    expect(getProductFeaturesByStatus('implemented').length).toBeGreaterThan(0)
    expect(getProductFeaturesByStatus('planned').map(feature => feature.id)).toContain('planning.smart-reschedule')
    expect(getProductFeature('planning.smart-reschedule')?.implementation).toBe('planned')
  })

  it('declares only supported client platforms', () => {
    for (const feature of PRODUCT_FEATURE_CATALOG) {
      expect(feature.platforms.length).toBeGreaterThan(0)
      for (const platform of feature.platforms) {
        expect(['web', 'android']).toContain(platform)
      }
    }
  })
})
