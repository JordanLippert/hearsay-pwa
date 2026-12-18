import { test, expect, mock, afterEach } from "bun:test";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { VoiceButton } from "../../src/react/VoiceButton";

afterEach(() => {
  cleanup();
});

test("press-release mode calls onStart on pointer down and onStop on pointer up", () => {
  const onStart = mock(() => {});
  const onStop = mock(() => {});
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={onStart} onStop={onStop}>
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  fireEvent.pointerDown(button);
  expect(onStart).toHaveBeenCalledTimes(1);

  fireEvent.pointerUp(button);
  expect(onStop).toHaveBeenCalledTimes(1);
});

test("press-drag-lock mode fires onLockChange(true) past the lock threshold", () => {
  const onStart = mock(() => {});
  const onStop = mock(() => {});
  const onLockChange = mock(() => {});
  const { getByRole } = render(
    <VoiceButton
      mode="press-drag-lock"
      lockThreshold={50}
      onStart={onStart}
      onStop={onStop}
      onLockChange={onLockChange}
    >
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  fireEvent.pointerDown(button, { clientY: 100 });
  fireEvent.pointerMove(button, { clientY: 30 }); // moved 70px up, past threshold of 50
  expect(onLockChange).toHaveBeenCalledWith(true);

  fireEvent.pointerUp(button);
  // locked: releasing the pointer must NOT stop the recording
  expect(onStop).not.toHaveBeenCalled();
});

test("press-drag-lock mode behaves like press-release when movement stays under the threshold", () => {
  const onStart = mock(() => {});
  const onStop = mock(() => {});
  const onLockChange = mock(() => {});
  const { getByRole } = render(
    <VoiceButton
      mode="press-drag-lock"
      lockThreshold={50}
      onStart={onStart}
      onStop={onStop}
      onLockChange={onLockChange}
    >
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  fireEvent.pointerDown(button, { clientY: 100 });
  fireEvent.pointerMove(button, { clientY: 70 }); // moved 30px up, under threshold of 50
  expect(onLockChange).not.toHaveBeenCalled();

  fireEvent.pointerUp(button);
  expect(onStop).toHaveBeenCalledTimes(1);
});

test("renders with touch styles that keep a press-and-drag from scrolling or selecting", () => {
  // Read from React's markup: happy-dom drops -webkit-touch-callout, which only
  // WebKit implements.
  const html = renderToStaticMarkup(
    <VoiceButton mode="press-drag-lock" onStart={() => {}} onStop={() => {}}>
      Hold to talk
    </VoiceButton>,
  );
  const style = html.match(/style="([^"]*)"/)?.[1].split(";") ?? [];

  expect(style).toContain("touch-action:none");
  expect(style).toContain("user-select:none");
  expect(style).toContain("-webkit-user-select:none");
  expect(style).toContain("-webkit-touch-callout:none");
});

test("a consumer style is merged over the default touch styles", () => {
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={() => {}} onStop={() => {}} style={{ touchAction: "manipulation", color: "red" }}>
      Hold to talk
    </VoiceButton>,
  );
  const style = getByRole("button").style;

  expect(style.getPropertyValue("touch-action")).toBe("manipulation");
  expect(style.getPropertyValue("color")).toBe("red");
  expect(style.getPropertyValue("user-select")).toBe("none");
});

test("a long press does not open the context menu", () => {
  const onContextMenu = mock(() => {});
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={() => {}} onStop={() => {}} onContextMenu={onContextMenu}>
      Hold to talk
    </VoiceButton>,
  );

  const notCanceled = fireEvent.contextMenu(getByRole("button"));

  expect(notCanceled).toBe(false);
  expect(onContextMenu).toHaveBeenCalledTimes(1);
});

test("native button props are passed through", () => {
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={() => {}} onStop={() => {}} id="mic" aria-label="Record" data-testid="voice">
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  expect(button.getAttribute("id")).toBe("mic");
  expect(button.getAttribute("aria-label")).toBe("Record");
  expect(button.getAttribute("data-testid")).toBe("voice");
  expect(button.getAttribute("type")).toBe("button");
});

test("the consumer's pointer and keyboard handlers run alongside the button's own", () => {
  const onStart = mock(() => {});
  const onStop = mock(() => {});
  const handlers = {
    onPointerDown: mock(() => {}),
    onPointerMove: mock(() => {}),
    onPointerUp: mock(() => {}),
    onPointerCancel: mock(() => {}),
    onKeyDown: mock(() => {}),
    onKeyUp: mock(() => {}),
  };
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={onStart} onStop={onStop} {...handlers}>
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  fireEvent.pointerDown(button);
  fireEvent.pointerMove(button);
  fireEvent.pointerUp(button);
  fireEvent.pointerDown(button);
  fireEvent.pointerCancel(button);
  fireEvent.keyDown(button, { key: "Enter" });
  fireEvent.keyUp(button, { key: "Enter" });

  expect(handlers.onPointerDown).toHaveBeenCalledTimes(2);
  expect(handlers.onPointerMove).toHaveBeenCalledTimes(1);
  expect(handlers.onPointerUp).toHaveBeenCalledTimes(1);
  expect(handlers.onPointerCancel).toHaveBeenCalledTimes(1);
  expect(handlers.onKeyDown).toHaveBeenCalledTimes(1);
  expect(handlers.onKeyUp).toHaveBeenCalledTimes(1);
  expect(onStart).toHaveBeenCalledTimes(3);
  expect(onStop).toHaveBeenCalledTimes(3);
});

test("a disabled button never calls onStart", () => {
  const onStart = mock(() => {});
  const { getByRole } = render(
    <VoiceButton mode="press-release" onStart={onStart} onStop={() => {}} disabled>
      Hold to talk
    </VoiceButton>,
  );
  const button = getByRole("button");

  fireEvent.pointerDown(button);
  fireEvent.keyDown(button, { key: " " });

  expect(button.hasAttribute("disabled")).toBe(true);
  expect(onStart).not.toHaveBeenCalled();
});

test("disabling the button during a held press ends the press", () => {
  const onStop = mock(() => {});
  const button = (disabled: boolean) => (
    <VoiceButton mode="press-release" onStart={() => {}} onStop={onStop} disabled={disabled}>
      Hold to talk
    </VoiceButton>
  );
  const { getByRole, rerender } = render(button(false));

  fireEvent.pointerDown(getByRole("button"));
  rerender(button(true));
  expect(onStop).toHaveBeenCalledTimes(1);

  // No press held: disabling again must not stop anything.
  rerender(button(false));
  rerender(button(true));
  expect(onStop).toHaveBeenCalledTimes(1);
});
