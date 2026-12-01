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
};

const VIEWPORT_GUTTER = 12;
const POPOVER_GAP = 10;

export default function TruncatedTextPopover({
  text,
  className = "",
  maxLines = 2,
}: TruncatedTextPopoverProps) {
  const previewRef = useRef<HTMLParagraphElement>(null);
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
    if (!preview) return;
    const nextOverflowing =
      preview.scrollHeight > preview.clientHeight + 1 ||
      preview.scrollWidth > preview.clientWidth + 1;
    setIsOverflowing(nextOverflowing);
  }, []);

  const measureEllipsisPosition = useCallback(() => {
    const preview = previewRef.current;
    const wrapper = preview?.parentElement;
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
  }, []);

  useEffect(() => {
    if (!isOverflowing) setOpen(false);
  }, [isOverflowing]);

  useLayoutEffect(() => {
    measureOverflow();
    const preview = previewRef.current;
    if (!preview) return;
    if (isOverflowing) measureEllipsisPosition();

    const refreshMeasurements = () => {
      measureOverflow();
      if (isOverflowing) measureEllipsisPosition();
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refreshMeasurements);
    observer?.observe(preview);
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
    const rightLeft = anchor.right + POPOVER_GAP;
    const leftLeft = anchor.left - popup.width - POPOVER_GAP;
    const rightFits = rightLeft + popup.width <= window.innerWidth - VIEWPORT_GUTTER;
    const leftFits = leftLeft >= VIEWPORT_GUTTER;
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
      left = Math.min(
        Math.max(anchor.right - popup.width, VIEWPORT_GUTTER),
        window.innerWidth - popup.width - VIEWPORT_GUTTER,
      );
      const belowTop = anchor.bottom + POPOVER_GAP;
      const aboveTop = anchor.top - popup.height - POPOVER_GAP;
      if (belowTop + popup.height <= window.innerHeight - VIEWPORT_GUTTER) {
        top = belowTop;
        placement = "below";
      } else if (aboveTop >= VIEWPORT_GUTTER) {
        top = aboveTop;
        placement = "above";
      } else {
        top = Math.min(
          Math.max(belowTop, VIEWPORT_GUTTER),
          window.innerHeight - popup.height - VIEWPORT_GUTTER,
        );
        placement = "below";
      }
    }

    top = Math.min(
      Math.max(top, VIEWPORT_GUTTER),
      Math.max(VIEWPORT_GUTTER, window.innerHeight - popup.height - VIEWPORT_GUTTER),
    );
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
  }, []);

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
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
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
    <div
      className={`rr-truncated-preview${isOverflowing ? " is-truncated" : ""} ${className}`.trim()}
    >
      <p
        ref={previewRef}
        className="rr-truncated-preview-trigger"
        style={{ WebkitLineClamp: maxLines }}
      >
        {text}
      </p>
      {isOverflowing ? (
        <button
          ref={triggerRef}
          type="button"
          className="rr-truncated-preview-more"
          style={ellipsisPosition}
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
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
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
              {text}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
