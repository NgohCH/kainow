import type { AnchorHTMLAttributes, ButtonHTMLAttributes, Ref } from 'react';
import { buttonClass, type ButtonSize, type ButtonVariant } from './parts.ts';

type Look = { variant?: ButtonVariant; size?: ButtonSize };

/** The link variant looks like a plain button but its words use the deep accent, like every link. */
const withLink = (variant: ButtonVariant, className?: string) => (variant === 'link' ? ['btn-link', className].filter(Boolean).join(' ') : className);

/** The one button: main (the one step to take), plain, quiet (underlined text), danger (outlined in red). */
export function Button({ variant = 'plain', size, className, type = 'button', ...rest }: Look & ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  return <button type={type} className={buttonClass(variant, size, withLink(variant, className))} {...rest} />;
}

/** A link that looks like a plain button. */
export function ButtonLink({ variant = 'link', size, className, ...rest }: Look & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a className={buttonClass(variant, size, withLink(variant, className))} {...rest} />;
}
