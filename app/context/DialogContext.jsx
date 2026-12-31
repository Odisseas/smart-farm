import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import ConfirmDialog from '../components/ConfirmDialog';

const DialogContext = createContext(null);

export function DialogProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const showDialog = useCallback(config => {
    setDialog({
      title: config.title ?? '',
      message: config.message ?? '',
      icon: config.icon,
      options: config.options ?? [{ label: 'Εντάξει', style: 'recommended' }],
    });
  }, []);
  const hideDialog = useCallback(() => setDialog(null), []);
  const value = useMemo(() => ({ showDialog, hideDialog }), [showDialog, hideDialog]);

  return (
    <DialogContext.Provider value={value}>
      {children}
      <ConfirmDialog visible={Boolean(dialog)} title={dialog?.title} message={dialog?.message}
        icon={dialog?.icon} options={dialog?.options ?? []} onClose={hideDialog} />
    </DialogContext.Provider>
  );
}

export function useAppAlert() {
  const { showDialog } = useAppDialog();
  return useCallback((title, message, buttons = []) => {
    const options = Array.isArray(buttons) && buttons.length
      ? buttons.map(button => ({
          label: button.text || 'Εντάξει',
          style: button.style === 'cancel' ? 'cancel' : button.style === 'destructive' ? 'destructive' : 'recommended',
          onPress: button.onPress,
        }))
      : [{ label: 'Εντάξει', style: 'recommended' }];
    showDialog({ title: title ?? '', message: message ?? '', options });
  }, [showDialog]);
}

export function useAppDialog() {
  const context = useContext(DialogContext);
  if (!context) throw new Error('useAppDialog must be used within DialogProvider');
  return context;
}
