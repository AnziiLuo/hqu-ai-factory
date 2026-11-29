import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

/** 基础界面组件。全部用原生元素，键盘可用。 */

type Variant = 'primary' | 'default' | 'ghost' | 'danger';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-white border-accent hover:bg-accent-strong',
  default: 'bg-surface text-ink border-axis hover:bg-sunken',
  ghost: 'bg-transparent text-ink-2 border-transparent hover:bg-sunken',
  danger: 'bg-surface text-critical border-critical hover:bg-critical-soft',
};

export function Button({
  variant = 'default',
  small,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={`rf-btn inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        small ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm'
      } ${VARIANT[variant]} ${className}`}
    />
  );
}

/** 模态对话框。用原生 dialog：自带焦点圈定和 Esc 关闭。 */
export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
  className = '',
  aside,
}: {
  open: boolean;
  title: string;
  /** 不传则不能用 Esc 或点背景关闭 */
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** 给这个对话框单独加的样式 */
  className?: string;
  /** 放在正文左边的东西，例如说话的人的头像 */
  aside?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
      className={`m-auto rounded-xl border border-hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-black/35 ${className}`}
      style={{ width: `min(92vw, ${wide ? '54rem' : '34rem'})` }}
    >
      {open && (
        <div className="flex max-h-[88vh] flex-col">
          <div className="rf-dialog-title flex items-start justify-between gap-4 border-b border-hairline px-5 py-3">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="rounded px-1.5 text-lg leading-none text-ink-3 hover:bg-sunken hover:text-ink"
              >
                ×
              </button>
            )}
          </div>
          <div className="overflow-y-auto px-5 py-4 text-sm leading-relaxed">
            {aside ? (
              <div className="flex items-start gap-4">
                {aside}
                <div className="min-w-0 flex-1">{children}</div>
              </div>
            ) : (
              children
            )}
          </div>
          {footer && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-hairline px-5 py-3">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
  name,
}: {
  checked: boolean;
  onChange(next: boolean): void;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** 这个开关对应哪一项设置，供自动测试定位 */
  name?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3 py-1.5">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        data-setting={name}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-4 w-4 accent-[var(--color-accent)]"
      />
      <label htmlFor={id} className={disabled ? 'opacity-50' : ''}>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-ink-2">{hint}</span>}
      </label>
    </div>
  );
}

export type Status = 'good' | 'bad' | 'warn' | 'info';

/** 状态图标。状态从不只靠颜色表达：图标的形状各不相同，旁边还有文字。 */
export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true } as const;
  if (status === 'good') {
    return (
      <svg {...common} className="inline-block shrink-0 align-[-2px]">
        <circle cx="8" cy="8" r="7" fill="var(--color-good)" />
        <path
          d="M4.6 8.3 7 10.6l4.4-5"
          fill="none"
          stroke="#fff"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === 'bad') {
    return (
      <svg {...common} className="inline-block shrink-0 align-[-2px]">
        <rect x="1" y="1" width="14" height="14" rx="3" fill="var(--color-critical)" />
        <path d="M5 5l6 6M11 5l-6 6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (status === 'warn') {
    return (
      <svg {...common} className="inline-block shrink-0 align-[-2px]">
        <path d="M8 1.2 15.2 14H.8z" fill="var(--color-warning)" />
        <path d="M8 6v4" stroke="#0b0b0b" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="12" r="0.9" fill="#0b0b0b" />
      </svg>
    );
  }
  return (
    <svg {...common} className="inline-block shrink-0 align-[-2px]">
      <circle cx="8" cy="8" r="7" fill="none" stroke="var(--color-ink-3)" strokeWidth="1.4" />
      <path d="M8 7.2v4" stroke="var(--color-ink-3)" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="8" cy="4.9" r="0.9" fill="var(--color-ink-3)" />
    </svg>
  );
}

export function Card({
  title,
  children,
  className = '',
  aside,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  aside?: ReactNode;
}) {
  return (
    <section className={`rf-card rounded-lg border border-hairline bg-surface ${className}`}>
      {title && (
        <div className="rf-card-title flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** 把文字下载成文件 */
export function downloadText(filename: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * 复制文字。
 * 用 http://<IP> 这样的地址访问时，浏览器不开放剪贴板接口（它只对 HTTPS 和 localhost 开放），
 * 所以接口不可用或被拒绝时，退回到“选中一个临时文本框再执行复制命令”的老办法。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 接着试老办法
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.setAttribute('aria-hidden', 'true');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  // 模态对话框打开时，对话框外面的元素不能聚焦，所以放在对话框里面
  (document.querySelector('dialog[open]') ?? document.body).appendChild(box);
  try {
    box.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    box.remove();
    active?.focus();
  }
}
