import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";

type PreviewPosition = {
  left: number;
  top: number;
  placement: "left" | "right" | "below" | "above";
  arrowOffset: number;
};

type EllipsisPosition = {
  left: number;
  top: number;
};

type TruncatedTextPopoverProps = {
  text: string;
  className?: string;
  maxLines?: number;
  singleLine?: boolean;
  title?: string;
  boundsSelector?: string;
  placementPreference?: "auto" | "vertical";
};

const VIEWPORT_GUTTER = 12;
const POPOVER_GAP = 10;

export default function TruncatedTextPopover({
  text,
  className = "",
  maxLines = 2,
  singleLine = false,
  title,
  boundsSelector,
  placementPreference = "auto",
}: TruncatedTextPopoverProps) {
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const previewRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tooltipId = useId();
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PreviewPosition>({
    left: VIEWPORT_GUTTER,
    top: VIEWPORT_GUTTER,
    placement: "below",
    arrowOffset: 24,
  });
  const [ellipsisPosition, setEllipsisPosition] = useState<EllipsisPosition>({ left: 0, top: 0 });

  const measureOverflow = useCallback(() => {
    const preview = previewRef.current;
    const wrapper = wrapperRef.current;
    if (!preview) return;
    if (singleLine && wrapper) {
      setIsOverflowing(preview.scrollWidth > wrapper.clientWidth + 1);
      return;
    }
    const nextOverflowing =
      preview.scrollHeight > preview.clientHeight + 1 ||
      preview.scrollWidth > preview.clientWidth + 1;
    setIsOverflowing(nextOverflowing);
  }, [singleLine]);

  const measureEllipsisPosition = useCallback(() => {
    if (singleLine) return;
    const preview = previewRef.current;
    const wrapper = wrapperRef.current;
    if (!preview || !wrapper) return;

    const textNode = Array.from(preview.childNodes).find(
      (node): node is Text => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent),
    );
    const previewRect = preview.getBoundingClientRect();
    const wrapperRect = wrapper.getBoundingClientRect();
    const visibleBottom = previewRect.top + preview.clientHeight;
    let left = preview.clientWidth - (triggerRef.current?.offsetWidth ?? 24);
    let top = Math.max(0, preview.clientHeight - 24);

    if (textNode) {
      const range = document.createRange();
      for (let index = textNode.length - 1; index >= 0; index -= 1) {
        range.setStart(textNode, index);
        range.setEnd(textNode, index + 1);
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.bottom <= visibleBottom + 1) {
          left = rect.right - wrapperRect.left + 2;
          top = rect.top - wrapperRect.top;
          break;
        }
      }
      range.detach();
    }

    const maxLeft = Math.max(0, wrapper.clientWidth - (triggerRef.current?.offsetWidth ?? 24));
    setEllipsisPosition({ left: Math.min(Math.max(0, left), maxLeft), top: Math.max(0, top) });
  }, [singleLine]);

  useEffect(() => {
    if (!isOverflowing) setOpen(false);
  }, [isOverflowing]);

  useLayoutEffect(() => {
    measureOverflow();
    const preview = previewRef.current;
    const wrapper = wrapperRef.current;
    if (!preview) return;
    if (isOverflowing) measureEllipsisPosition();

    const refreshMeasurements = () => {
      measureOverflow();
      if (isOverflowing) measureEllipsisPosition();
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refreshMeasurements);
    observer?.observe(preview);
    if (wrapper) observer?.observe(wrapper);
    window.addEventListener("resize", refreshMeasurements);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", refreshMeasurements);
    };
  }, [measureOverflow, measureEllipsisPosition, text, maxLines, isOverflowing]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;

    const anchor = trigger.getBoundingClientRect();
    const popup = popover.getBoundingClientRect();
    const bounds = boundsSelector
      ? trigger.closest(boundsSelector)?.getBoundingClientRect()
      : undefined;
    const minLeft = Math.max(VIEWPORT_GUTTER, (bounds?.left ?? 0) + VIEWPORT_GUTTER);
    const maxRight = Math.min(
      window.innerWidth - VIEWPORT_GUTTER,
      (bounds?.right ?? window.innerWidth) - VIEWPORT_GUTTER,
    );
    const minTop = Math.max(VIEWPORT_GUTTER, (bounds?.top ?? 0) + VIEWPORT_GUTTER);
    const maxBottom = Math.min(
      window.innerHeight - VIEWPORT_GUTTER,
      (bounds?.bottom ?? window.innerHeight) - VIEWPORT_GUTTER,
    );

    const rightLeft = anchor.right + POPOVER_GAP;
    const leftLeft = anchor.left - popup.width - POPOVER_GAP;
    const rightFits = placementPreference === "auto" && rightLeft + popup.width <= maxRight;
    const leftFits = placementPreference === "auto" && leftLeft >= minLeft;
    let left: number;
    let top: number;
    let placement: PreviewPosition["placement"];

    if (rightFits) {
      left = rightLeft;
      top = anchor.top + (anchor.height - popup.height) / 2;
      placement = "right";
    } else if (leftFits) {
      left = leftLeft;
      top = anchor.top + (anchor.height - popup.height) / 2;
      placement = "left";
    } else {
      const maxLeft = Math.max(minLeft, maxRight - popup.width);
      left = Math.min(Math.max(anchor.right - popup.width, minLeft), maxLeft);
      const belowTop = anchor.bottom + POPOVER_GAP;
      const aboveTop = anchor.top - popup.height - POPOVER_GAP;
      if (belowTop + popup.height <= maxBottom) {
        top = belowTop;
        placement = "below";
      } else if (aboveTop >= minTop) {
        top = aboveTop;
        placement = "above";
      } else {
        top = Math.min(Math.max(belowTop, minTop), Math.max(minTop, maxBottom - popup.height));
        placement = "below";
      }
    }

    top = Math.min(Math.max(top, minTop), Math.max(minTop, maxBottom - popup.height));
    const verticalArrow = placement === "left" || placement === "right";
    const arrowOffset = Math.min(
      Math.max(
        verticalArrow
          ? anchor.top + anchor.height / 2 - top
          : anchor.left + anchor.width / 2 - left,
        14,
      ),
      Math.max(14, (verticalArrow ? popup.height : popup.width) - 14),
    );
    setPosition({ left, top, placement, arrowOffset });
  }, [boundsSelector, placementPreference]);

  useLayoutEffect(() => {
    if (!open || !isOverflowing) return;
    updatePosition();
    const popover = popoverRef.current;
    const observer =
      typeof ResizeObserver === "undefined" || !popover ? null : new ResizeObserver(updatePosition);
    if (popover) observer?.observe(popover);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, isOverflowing, updatePosition, text]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("keydown", dismissEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("keydown", dismissEscape, true);
    };
  }, [open]);

  const cancelClose = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  };

  const closeSoon = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 140);
  };

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    [],
  );

  return (
    <span
      ref={wrapperRef}
      className={`rr-truncated-preview${singleLine ? " is-single-line" : ""}${isOverflowing ? " is-truncated" : ""} ${className}`.trim()}
    >
      <span
        ref={previewRef}
        className="rr-truncated-preview-trigger"
        style={singleLine ? undefined : { WebkitLineClamp: maxLines }}
      >
        {text}
      </span>
      {isOverflowing ? (
        <button
          ref={triggerRef}
          type="button"
          className="rr-truncated-preview-more"
          style={singleLine ? undefined : ellipsisPosition}
          aria-label="Show full text"
          aria-expanded={open}
          aria-describedby={open ? tooltipId : undefined}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse" || event.pointerType === "pen") {
              cancelClose();
              setOpen(true);
            }
          }}
          onPointerLeave={closeSoon}
          onFocus={() => {
            cancelClose();
            setOpen(true);
          }}
          onBlur={closeSoon}
          onClick={() => setOpen(true)}
        >
          ...
        </button>
      ) : null}
      {open && isOverflowing
        ? createPortal(
            <div
              ref={popoverRef}
              id={tooltipId}
              role="tooltip"
              className="rr-truncated-preview-popover"
              data-placement={position.placement}
              style={
                {
                  left: position.left,
                  top: position.top,
                  "--rr-preview-arrow-offset": `${position.arrowOffset}px`,
                } as CSSProperties
              }
              onPointerEnter={cancelClose}
              onPointerLeave={closeSoon}
            >
              {title ? <strong className="rr-truncated-preview-title">{title}</strong> : null}
              <span className="rr-truncated-preview-body">{text}</span>
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
