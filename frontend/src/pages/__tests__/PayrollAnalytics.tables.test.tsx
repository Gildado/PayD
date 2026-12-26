import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PayrollAnalytics from '../PayrollAnalytics';

const analytics = {
  summary: {
    totalPayroll: 500000,
    totalTransactions: 350,
    successRate: 94.2,
    activeEmployees: 42,
  },
  trends: [
    { month: 'Jan 25', total: 40000, count: 16 },
    { month: 'Feb 25', total: 42000, count: 17 },
  ],
  currencyBreakdown: [
    { currency: 'USDC', value: 62 },
    { currency: 'XLM', value: 28 },
  ],
  paymentMetrics: [
    { month: 'Jan 25', success: 80, failure: 5, pending: 2 },
    { month: 'Feb 25', success: 85, failure: 3, pending: 1 },
  ],
  departmentBreakdown: [
    { department: 'Engineering', total: 200000, headcount: 18 },
    { department: 'Sales', total: 100000, headcount: 10 },
  ],
};

function renderCharts() {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryDefaults(['anomalyDigest'], { initialData: { summary: { totalAnomalies: 0 } } });
  client.setQueryDefaults(['payrollAnalytics'], { initialData: analytics });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PayrollAnalytics />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return client;
}

describe('Payroll chart data', () => {
  it.each([
    ['Payroll Cost Trend', ['Month', 'Total cost ($)'], ['Jan 25', '40000']],
    ['Currency Breakdown', ['Currency', 'Share (%)'], ['USDC', '62']],
    [
      'Transaction Status Metrics',
      ['Month', 'Successful', 'Failed', 'Pending'],
      ['Jan 25', '80', '5', '2'],
    ],
    ['Department Cost Distribution', ['Department', 'Total cost ($)'], ['Engineering', '200000']],
  ] as const)('offers a keyboard accessible table for %s', async (label, columns, row) => {
    const user = userEvent.setup();
    renderCharts();
    const button = screen.getByRole('button', { name: 'View as table — ' + label });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.focus();
    await user.keyboard('{Enter}');
    const table = screen.getByRole('table', { name: label });
    expect(button.getAttribute('aria-controls')).toBe(table.parentElement?.id);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent)
    ).toEqual(columns);
    expect(
      Array.from(table.querySelectorAll('tbody tr:first-child > *'), (c) => c.textContent)
    ).toEqual(row);
    expect(within(table).getAllByRole('rowheader')).toHaveLength(2);
    expect(screen.getAllByRole('table')).toHaveLength(1);
    await user.keyboard(' ');
    expect(screen.queryByRole('table', { name: label })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('updates the open table when the chart result changes and preserves zero', async () => {
    const user = userEvent.setup();
    const client = renderCharts();
    const button = screen.getByRole('button', { name: 'View as table — Payroll Cost Trend' });
    await user.click(button);
    const table = screen.getByRole('table', { name: 'Payroll Cost Trend' });
    client.setQueriesData(
      { queryKey: ['payrollAnalytics'] },
      { ...analytics, trends: [{ month: 'Mar 25', total: 0, count: 0 }] }
    );
    expect(await within(table).findByText('0')).toBeTruthy();
    expect(within(table).queryByText('40000')).toBeNull();
    client.setQueriesData({ queryKey: ['payrollAnalytics'] }, { ...analytics, trends: [] });
    expect(await within(table).findByText('No data for this period.')).toBeTruthy();
  });
});
