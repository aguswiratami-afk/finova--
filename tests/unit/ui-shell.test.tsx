// @vitest-environment jsdom
import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';
import {DataTable} from '@/src/components/data-display/DataTable';
import {ModalDialog} from '@/src/components/dialogs/ModalDialog';
import {ToastProvider} from '@/src/components/feedback/ToastContext';
import {AuthProvider} from '@/src/features/auth/AuthContext';
import {AuthPage} from '@/src/features/auth/AuthPage';
import {ThemeProvider} from '@/src/features/theme/ThemeContext';
import {I18nProvider} from '@/src/i18n/I18nContext';

describe('FINOVA Shared UI Shell Components', () => {
  it('renders DataTable populated, filtered, empty, loading, and error states', () => {
    const rows = [
      {id: '1', code: 'COMP-01', name: 'Nusantara Manufacturing'},
      {id: '2', code: 'COMP-02', name: 'Nusantara Retail'},
    ];
    const columns = [
      {
        key: 'code',
        header: 'Code',
        searchValue: (r: (typeof rows)[number]) => r.code,
        render: (r: (typeof rows)[number]) => r.code,
      },
      {
        key: 'name',
        header: 'Name',
        searchValue: (r: (typeof rows)[number]) => r.name,
        render: (r: (typeof rows)[number]) => r.name,
      },
    ];

    const {rerender} = render(
      <DataTable
        data={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search company"
      />,
    );

    expect(screen.getByText('Nusantara Manufacturing')).toBeInTheDocument();
    expect(screen.getByText('Nusantara Retail')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Search company');
    fireEvent.change(searchInput, {target: {value: 'Retail'}});
    expect(screen.queryByText('Nusantara Manufacturing')).not.toBeInTheDocument();
    expect(screen.getByText('Nusantara Retail')).toBeInTheDocument();

    rerender(
      <DataTable
        data={[]}
        columns={columns}
        getRowKey={(r) => r.id}
        emptyTitle="No companies"
        emptyDescription="Create a company first."
      />,
    );
    expect(screen.getByText('No companies')).toBeInTheDocument();

    rerender(<DataTable data={[]} columns={columns} getRowKey={(r) => r.id} loading />);
    expect(screen.getByRole('status', {name: 'Loading table'})).toBeInTheDocument();

    rerender(
      <DataTable data={[]} columns={columns} getRowKey={(r) => r.id} error="Database timeout" />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Database timeout');
  });

  it('handles ModalDialog Escape key dismissal', () => {
    const onClose = vi.fn();
    render(
      <ModalDialog open onClose={onClose} title="Switch Company">
        <p>Select target company</p>
      </ModalDialog>,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('switches between Sign In and Register Company tabs on AuthPage', async () => {
    // Mock session check cleanly for AuthProvider in jsdom
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: {
            authenticated: false,
            auth_mode: 'sandbox',
            dev_sample_enabled: true,
            user: null,
            active_company: null,
            memberships: [],
            request_id: 'test-req',
          },
        }),
      }),
    );

    render(
      <ThemeProvider>
        <I18nProvider initialLocale="id">
          <ToastProvider>
            <AuthProvider>
              <AuthPage />
            </AuthProvider>
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    const registerTab = await screen.findByRole('tab', {name: 'Daftar Perusahaan'});
    fireEvent.click(registerTab);
    expect(await screen.findByLabelText(/Nama Perusahaan/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Kode Perusahaan/i)).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});
