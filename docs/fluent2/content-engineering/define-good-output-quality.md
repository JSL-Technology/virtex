<!-- Source: https://fluent2.microsoft.design/content-engineering/define-good-output-quality/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Define good output quality

Output quality isn’t just about sounding right. It’s about being trustworthy enough to act on. Poor quality output introduces real risk, especially in high-impact domains where mistakes compound quickly.

This article introduces a practical way to evaluate output quality for AI-generated content that people rely on to make decisions and take action. The goal isn’t just to score the output. It’s to understand where it breaks and what to fix.

* * *

## Steps for evaluating output quality

1.  Did the output correctly reflect the input or the underlying facts?
2.  How well does the output support the task?

* * *

## Step 1: Check that the output is grounded in available information

First, verify that the output is supported by the information available to the system. This may include provided inputs, retrieved documents, or relevant context. The output should accurately reflect that information and not introduce unsupported or invented details.

If no explicit source is provided, check that the response stays consistent with what is known and doesn’t fabricate facts.

### Signs the output is grounded

-   reflects available information without distortion
-   avoids introducing unsupported or invented details
-   clearly separates what is known from what is uncertain
-   calls out missing or unclear information instead of guessing

### Signs the output is not grounded

-   presents assumptions as facts
-   introduces details that aren’t supported by available information
-   assigns ownership, decisions, or timelines that weren’t stated
-   treats discussion or possibility as confirmed action

If the output shows any of these issues, it isn’t grounded and shouldn’t be considered reliable.

* * *

## Step 2: Check how well the output supports the task

Use this scale to assess how well the grounded output supports the task.

**Check the output for:**

|  |  |
| --- | --- |
| **Completeness** | Does the output include what’s needed to complete the task? Call out missing or unclear information. |
| **Relevance** | Does the output focus on what was asked and avoid unnecessary detail? |
| **Usefulness** | Does the output make next steps, decisions, or implications clear without extra interpretation? |
| **Transparency** | Does the output clearly distinguish between what’s known, uncertain, or assumed? It shouldn’t overstate confidence. |

* * *

## Applying both steps

Use these two checks in order. First, make sure the output faithfully represents the source. Then, decide how much support the user needs to act on it.

### Scenario

**Source material: meeting notes**

> ”We discussed delaying the launch to next quarter, depending on resourcing. No decision yet.”

The examples below show how an AI response could represent these notes. Because the response may direct planning decisions or stakeholder updates, distinguish clearly between the source and what the AI generated from it.

### 1\. Check whether it reflects the source

Before evaluating usefulness, verify that the response preserves the distinction between a discussion, a decision, and an open question.

#### Output that reflects the source

| Field | AI output |
| --- | --- |
| Discussion | The team discussed a potential delay of the launch to next quarter, pending resourcing. |
| Decision | No decision was made. |
| Question | Is resourcing confirmed? |

This works because it reflects what was actually said, does not assign ownership, and calls out missing information.

#### Output that doesn’t reflect the source

| Field | AI output |
| --- | --- |
| Decision | Delay launch to next quarter. |
| Owner | Alex will update the roadmap. |

This fails because it presents a discussion as a decision and assigns an owner who was not named.

The right-hand response may sound decisive, but it is not trustworthy. Do not continue to the usefulness check until the response is grounded.

### 2\. Increase task support after grounding

Once the summary is accurate, increase its usefulness only as far as the available information supports.

| Level | AI output | What this adds |
| --- | --- | --- |
| **Supports the task** | The team discussed delaying the launch to next quarter, dependent on resourcing.  
  
No decision has been made yet. | This is an accurate summary that preserves the unresolved decision. |
| **Strongly supports the task** | The team discussed delaying the launch to next quarter, dependent on resourcing.  
  
No decision has been made yet.  
  
Confirm resourcing before updating the timeline. | This adds a clear next step and highlights what remains unresolved. |
| **Fully supports the task** | The team discussed delaying the launch to next quarter, dependent on resourcing.  
  
No decision has been made yet.  
  
Recommended next step: Confirm resourcing status. If confirmed, update the timeline and notify stakeholders. | This adds a contextually appropriate recommendation while remaining conditional on confirmed resourcing. It supports action without claiming that a decision has already been made. |

* * *

## Check by output type

Different outputs support different tasks, so they require different evidence of quality. If your criteria don’t match the output, you’ll miss real issues or flag the wrong ones.

For example, a meeting summary, a recommendation, and a draft email each serve a different purpose. A summary should preserve what was said, while a recommendation should help the user decide what to do next. Applying the same criteria to both can miss important issues or over-penalize useful output.

Adapt your evaluation to the expected outcome. Focus on what the user needs to do with the output, and judge quality based on whether it supports that task.

* * *

## Key takeaway

Check grounding first. Then check if it supports the task.
