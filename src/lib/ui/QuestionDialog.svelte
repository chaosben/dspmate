<script lang="ts">
  import { device, type Question } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";

  let { question }: { question: Question } = $props();
</script>

<dialog class="modal" aria-labelledby="question-title" {@attach (dialog) => dialog.showModal()} onclose={() => device.question === question && question.answer(false)}>
  <div class="modal-box">
    <h3 id="question-title" class="text-lg font-semibold">{question.title}</h3>
    {#each question.lines as line (line)}<p class="pt-3">{line}</p>{/each}
    <div class="modal-action">
      <button class="btn btn-ghost" onclick={() => question.answer(false)}>{locale.t("cancel")}</button>
      <button class="btn btn-warning" onclick={() => question.answer(true)}>{question.action}</button>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>{locale.t("dismiss")}</button></form>
</dialog>
