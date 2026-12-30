import React from "react";

const classes = (...values) => values.filter(Boolean).join(" ");

/**
 * Shared, behaviour-preserving UI primitives.
 * Existing product classes remain the source of visual variants so this layer
 * can be adopted incrementally without changing feature-specific styling.
 */
export const ActionButton = React.forwardRef(function ActionButton(
  { className, ...props },
  ref
) {
  return <button ref={ref} className={classes("hubPrimitiveButton", className)} {...props} />;
});

export const TextInput = React.forwardRef(function TextInput(
  { className, ...props },
  ref
) {
  return <input ref={ref} className={classes("hubPrimitiveInput", className)} {...props} />;
});

export function Surface({ as: Element = "div", className, children, ...props }) {
  return <Element className={classes("hubPrimitiveSurface", className)} {...props}>{children}</Element>;
}

export function TableShell({ className, children, ...props }) {
  return <div className={classes("hubPrimitiveTable", className)} {...props}>{children}</div>;
}

export function EmptyState({ as: Element = "div", className, children, label, ...props }) {
  return <Element className={classes("hubPrimitiveEmptyState", className)} role={props.role || "status"} aria-label={label} {...props}>{children}</Element>;
}

export function DialogSurface({ className, label, modal = false, children, ...props }) {
  return <div className={classes("hubPrimitiveDialog", className)} role="dialog" aria-label={label} aria-modal={modal || undefined} {...props}>{children}</div>;
}

export function MenuSurface({ className, label, role = "group", children, ...props }) {
  return <div className={classes("hubPrimitiveMenu", className)} role={role} aria-label={label} {...props}>{children}</div>;
}

export function StatusBadge({ className, tone = "neutral", children, ...props }) {
  return <span className={classes("hubPrimitiveBadge", `hubPrimitiveBadge--${tone}`, className)} {...props}>{children}</span>;
}
