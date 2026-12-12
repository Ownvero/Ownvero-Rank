import { it, expect } from 'vitest';
import { parseRoute, routeQuery } from './navigation.js';
it('round-trips saved state without arbitrary URL keys or foreign workspaces', () => {
  const route = parseRoute('?section=research&project=p&tenant=t&range=90d&q=a%26b&tab=serp&junk=42', ['t']);
  expect(route.filters).toEqual({ q: 'a&b', tab: 'serp' });
  expect(parseRoute(routeQuery(route), ['t'])).toEqual(route);
  expect(parseRoute('?section=constructor&tenant=foreign&range=yesterday', ['me'])).toMatchObject({
    section: 'overview', tenant: 'me', range: '30d',
  });
});
