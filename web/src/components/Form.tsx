import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type AriaAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Icon, type IconName } from "./Icon";

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
  required?: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldProps {
  label: ReactNode;
  /** Help text under the control. */
  hint?: ReactNode;
  /** Error text; marks the control `aria-invalid`. */
  error?: ReactNode;
  /** Shows "Optional" next to the label. */
  optional?: boolean;
  required?: boolean;
  /** Text on the right of the label row, e.g. a character count. */
  aside?: ReactNode;
  /** Use a specific id for the control (otherwise generated). */
  id?: string;
  className?: string;
  children: ReactNode;
}

/** Label + control + hint/error. Controls inside pick up id and aria wiring automatically. */
export function Field({ label, hint, error, optional, required, aside, id, className, children }: FieldProps) {
  const auto = useId();
  const controlId = id ?? `f${auto.replace(/:/g, "")}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={["field", error ? "field--invalid" : "", className ?? ""].filter(Boolean).join(" ")}>
      <div className="field__top">
        <label className="field__label" htmlFor={controlId}>
          {label}
          {optional && <span className="field__optional">Optional</span>}
        </label>
        {aside && <span className="field__aside">{aside}</span>}
      </div>
      <FieldContext.Provider value={{ id: controlId, describedBy, invalid: Boolean(error), required }}>{children}</FieldContext.Provider>
      {error && (
        <p className="field__error" id={errorId}>
          <Icon name="alertCircle" size={16} />
          <span>{error}</span>
        </p>
      )}
      {hint && (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

interface FieldWiring {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: AriaAttributes["aria-invalid"];
  required?: boolean;
}

/** Merge the surrounding Field's id, description and invalid state into a control's props. */
function useFieldProps<T extends FieldWiring>(props: T): T {
  const ctx = useContext(FieldContext);
  if (!ctx) return props;
  return {
    ...props,
    id: props.id ?? ctx.id,
    "aria-describedby": [props["aria-describedby"], ctx.describedBy].filter(Boolean).join(" ") || undefined,
    "aria-invalid": props["aria-invalid"] ?? (ctx.invalid || undefined),
    required: props.required ?? ctx.required,
  } as T;
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Icon inside the input, on the left. */
  icon?: IconName;
  /** Text inside the input, on the right (e.g. "QOR"). */
  suffix?: ReactNode;
  /** Use the monospace font (addresses, hashes). */
  mono?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ icon, suffix, mono, className, ...rest }, ref) {
  const props = useFieldProps(rest);
  const input = <input ref={ref} className={["input", mono ? "mono" : "", className ?? ""].filter(Boolean).join(" ")} {...props} />;
  if (!icon && !suffix) return input;
  return (
    <div className={["input-wrap", icon ? "input-wrap--icon" : "", suffix ? "input-wrap--suffix" : ""].filter(Boolean).join(" ")}>
      {icon && <Icon name={icon} size={18} className="input-wrap__icon" />}
      {input}
      {suffix && <span className="input-wrap__suffix">{suffix}</span>}
    </div>
  );
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea({ mono, className, rows = 4, ...rest }, ref) {
  const props = useFieldProps(rest);
  return <textarea ref={ref} rows={rows} className={["input", "textarea", mono ? "mono" : "", className ?? ""].filter(Boolean).join(" ")} {...props} />;
});

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: SelectOption[];
  /** Adds a first, empty option with this text. */
  placeholder?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ options, placeholder, className, ...rest }, ref) {
  const props = useFieldProps(rest);
  return (
    <div className="select-wrap">
      <select ref={ref} className={["input", "select", className ?? ""].filter(Boolean).join(" ")} {...props}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={16} className="select-wrap__chevron" />
    </div>
  );
});

export interface ToggleProps {
  checked: boolean;
  onChange(checked: boolean): void;
  /** Visible label next to the switch. */
  label: ReactNode;
  /** Secondary line under the label. */
  description?: ReactNode;
  disabled?: boolean;
  id?: string;
}

/** An on/off switch (`role="switch"`), with its state also written as "On"/"Off". */
export function Toggle({ checked, onChange, label, description, disabled, id }: ToggleProps) {
  const auto = useId();
  const tid = id ?? `t${auto.replace(/:/g, "")}`;
  return (
    <div className={["toggle", disabled ? "toggle--disabled" : ""].filter(Boolean).join(" ")}>
      <button
        id={tid}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${tid}-d` : undefined}
        className="toggle__switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle__thumb" />
      </button>
      <span className="toggle__text">
        <label htmlFor={tid} className="toggle__label">
          {label}
          <span className="toggle__state">{checked ? "On" : "Off"}</span>
        </label>
        {description && (
          <span className="toggle__desc" id={`${tid}-d`}>
            {description}
          </span>
        )}
      </span>
    </div>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> {
  checked: boolean;
  onChange(checked: boolean): void;
  label: ReactNode;
  description?: ReactNode;
}

export function Checkbox({ checked, onChange, label, description, id, disabled, ...rest }: CheckboxProps) {
  const auto = useId();
  const cid = id ?? `c${auto.replace(/:/g, "")}`;
  return (
    <div className={["checkbox", disabled ? "checkbox--disabled" : ""].filter(Boolean).join(" ")}>
      <input
        id={cid}
        type="checkbox"
        className="checkbox__input"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${cid}-d` : undefined}
        onChange={(e) => onChange(e.target.checked)}
        {...rest}
      />
      <span className="checkbox__box" aria-hidden>
        <Icon name="check" size={14} strokeWidth={2.5} />
      </span>
      <span className="checkbox__text">
        <label htmlFor={cid}>{label}</label>
        {description && (
          <span className="checkbox__desc" id={`${cid}-d`}>
            {description}
          </span>
        )}
      </span>
    </div>
  );
}
