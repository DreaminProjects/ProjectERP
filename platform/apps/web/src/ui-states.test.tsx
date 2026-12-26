import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => cleanup());
import { ConfirmButton, EmptyState, ErrorState, FieldError, Skeleton, SuccessToast } from './ui-states';

describe('ui-states', () => {
  it('ConfirmButton needs two clicks and can be disarmed', () => {
    const onConfirm = vi.fn();
    render(<ConfirmButton confirmLabel="Confirm reject?" onConfirm={onConfirm}>Reject</ConfirmButton>);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reject?' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('EmptyState names the next step, ErrorState offers retry', () => {
    const onRetry = vi.fn();
    render(
      <>
        <EmptyState title="No sales yet" description="Record your first sale to see it here." />
        <ErrorState description="The service did not respond." onRetry={onRetry} />
      </>,
    );
    expect(screen.getByText('No sales yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('SuccessToast announces via role=status and dismisses', () => {
    const onDismiss = vi.fn();
    render(<SuccessToast message="Sale saved — NPR 65,000.00." onDismiss={onDismiss} />);
    expect(screen.getByRole('status')).toHaveTextContent('Sale saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss confirmation' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('FieldError is announced and Skeleton holds a loading label', () => {
    render(
      <>
        <FieldError id="email-error">Enter a valid email address.</FieldError>
        <Skeleton label="Loading sales" />
      </>,
    );
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading sales' })).toBeTruthy();
  });
});

describe('toast system + form guard', () => {
  it('ToastHost shows success and error toasts from showToast', async () => {
    const { ToastHost, showToast } = await import('./ui-states');
    render(<ToastHost />);
    act(() => showToast('error', 'Trial request not submitted: check fields.'));
    expect(await screen.findByRole('alert')).toHaveTextContent('not submitted');
    act(() => showToast('success', 'Trial request submitted.'));
    expect(await screen.findByRole('status')).toHaveTextContent('submitted');
  });
});
