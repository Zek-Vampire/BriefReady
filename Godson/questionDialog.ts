type DialogOptions = {
  title: string;
  message?: string;
  action: string;
  input?: { label: string; type?: "password" | "text" | "textarea"; maxLength?: number };
  info?: boolean;
  choices?: string[];
  copyText?: string;
};

export function questionDialog({ title, message, action, input, info, choices, copyText }: DialogOptions): Promise<string | null> {
  const dialog = document.createElement("dialog");
  dialog.className = "br-dialog";
  dialog.setAttribute("aria-label", title);
  const heading = document.createElement("h2");
  heading.textContent = title;
  dialog.append(heading);
  if (message) {
    const description = document.createElement("p");
    description.className = "dialog-message";
    description.textContent = message;
    dialog.append(description);
  }
  const form = document.createElement("form");
  const field = input?.type === "textarea" ? document.createElement("textarea") : document.createElement("input");
  if (input) {
    if (field instanceof HTMLInputElement) field.type = input.type === "password" ? "password" : "text";
    field.name = input.type === "password" ? "password" : "response";
    field.required = true;
    field.maxLength = input.maxLength ?? 2000;
    field.autocomplete = input.type === "password" ? "current-password" : "off";
    field.autofocus = true;
    const label = document.createElement("label");
    label.className = "field";
    label.append(input.label, field);
    form.append(label);
  }
  const select = document.createElement("select");
  if (choices) {
    select.setAttribute("aria-label", "Role");
    for (const choice of choices) select.add(new Option(choice, choice));
    form.append(select);
  }
  const actions = document.createElement("div");
  actions.className = "choices";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "primary";
  submit.textContent = action;
  if (!info) {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.autofocus = !input;
    cancel.textContent = "Cancel";
    cancel.onclick = () => dialog.close();
    actions.append(cancel);
  }
  if (copyText) {
    const copy = document.createElement("button");
    const status = document.createElement("small");
    status.setAttribute("role", "status");
    copy.type = "button";
    copy.textContent = "Copy code";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(copyText);
        status.textContent = "Code copied.";
      } catch {
        status.textContent = "Select and copy the code from the message.";
      }
    };
    actions.append(copy, status);
  }
  actions.append(submit);
  form.append(actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve) => {
    let finished = false;
    function finish(answer: string | null) {
      if (finished) return;
      finished = true;
      window.removeEventListener("hashchange", cancelOnNavigate);
      if (dialog.open) dialog.close();
      field.value = "";
      dialog.remove();
      resolve(answer);
    }
    const cancelOnNavigate = () => finish(null);
    window.addEventListener("hashchange", cancelOnNavigate);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = input?.type === "password" ? field.value : field.value.trim();
      if (input && !value) {
        field.setCustomValidity("Enter a value to continue.");
        field.reportValidity();
        return;
      }
      finish(choices ? select.value : input ? value : "");
    });
    field.addEventListener("input", () => field.setCustomValidity(""));
    dialog.addEventListener("close", () => finish(null), { once: true });
    dialog.showModal();
  });
}

export async function confirmAction(title: string, message: string, action: string): Promise<boolean> {
  return (await questionDialog({ title, message, action })) !== null;
}
