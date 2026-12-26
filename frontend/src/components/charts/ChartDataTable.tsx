/* Adapted from FlashBoard examples/next-postgres/app/result-view.tsx.
MIT License

Copyright (c) 2026 Flashboard contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { useId, useState } from 'react';

type Cell = string | number | null;

// Keep the chart mounted for exports. Each disclosure reads its existing row array.
export function ChartDataTable<Row>({
  label,
  columns,
  rows,
  cells,
}: {
  label: string;
  columns: readonly string[];
  rows: readonly Row[];
  cells: (row: Row) => readonly Cell[];
}) {
  const id = useId();
  const [table, setTable] = useState(false);
  const action = table ? 'Hide data table' : 'View as table';
  return (
    <div className="mt-3 min-w-0">
      <button
        type="button"
        className="min-h-9 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-gray-600 dark:text-gray-100"
        aria-controls={id}
        aria-expanded={table}
        aria-label={action + ' — ' + label}
        onClick={() => setTable((v) => !v)}
      >
        {action}
      </button>
      <div
        id={id}
        hidden={!table}
        role="region"
        aria-label={label + ' data'}
        tabIndex={0}
        className="mt-2 max-h-72 overflow-auto rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {table && (
          <table className="w-full text-left text-sm tabular-nums text-gray-800 dark:text-gray-100">
            <caption className="sr-only">{label}</caption>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col" className="px-2 py-2">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="p-2">
                    No data for this period.
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const [category, ...values] = cells(row);
                return (
                  <tr key={category} className="border-t border-gray-200 dark:border-gray-700">
                    <th scope="row" className="p-2 font-medium">
                      {category}
                    </th>
                    {values.map((value, j) => (
                      <td key={columns[j + 1]} className="p-2">
                        {value ?? '—'}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
