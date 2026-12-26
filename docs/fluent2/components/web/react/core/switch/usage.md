<!-- Source: https://fluent2.microsoft.design/components/web/react/core/switch/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Switch Preview

A switch lets someone choose between two mutually exclusive options, like on or off. Activating a switch triggers an immediate change.

If you need a component that requires a submission step before applying a change, or if you need to specify an indeterminate state, try a [checkbox](https://fluent2.microsoft.design/components/web/react/core/checkbox/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/gv6rnd?file=/example.tsx)

## Resources

[

Switch storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-switch--docs)

[

Switch storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-switch--docs)

[

Switch pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/switch/)

* * *

## Layout

Use switches with labels in most cases. Labels can appear on top of or on either side of the switch. If you use a switch without a label, it must appear in a context that’s obvious. For example, in a data grid where the switch is represented by the column header.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fswitch1.B_urv6Np.webp&w=1536&h=472&f=png)

Keep switch labels close enough for intuitive associations

* * *

## Accessibility

If using a switch with an icon, use a `hidden` text label to identify the switch’s purpose to screen readers.

* * *

## Content

### Labels

Use a noun or short noun phrase for the label that describes the switch setting. Using only nouns in addition to the visual and programmed cues is often enough to infer state.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-01.cDtIC5p_.webp&w=1536&h=840&f=png)

If nouns are awkard or ambiguious, add verbs to help clarity. Verbs should always describe the positive state of the setting. Don’t use “Turn on” or “Turn off” in switch labels. Instead, use specific verbs that describe what it means for the setting to be enabled.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-02.BpsT4bfq.webp&w=1536&h=420&f=png)

Use specific verbs in switch labels if it helps clarity

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fswitch5.BngNZQEB.webp&w=728&h=440&f=png)

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-04.TfqEswqy.webp&w=728&h=440&f=png)

Ambiguous nouns and state indications in labels can cause extra confusion

Use sentence case with no end punctuation in switch labels. Never make a switch label a question.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-05.CEEZ0D6F.webp&w=1536&h=420&f=png)

Questions as switch labels can increase cognitive load

### Including more info

If you need to include an additional indication of a switch’s state, use a [tooltip](https://fluent2.microsoft.design/components/web/react/core/tooltip/usage).

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-06.Bvbgu01c.webp&w=1536&h=420&f=png)

If you need to include more information about the setting a switch triggers, try a switch [field](https://fluent2.microsoft.design/components/web/react/core/field/usage) with an [info button](https://fluent2.microsoft.design/components/web/react/core/infobutton/usage) or helper text.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-07.CYhG44_V.webp&w=1536&h=720&f=png)

If it makes sense to guide people away from the interaction to give them more information, try a [link](https://fluent2.microsoft.design/components/web/react/core/link/usage) to learn more about the topic. However, use caution when taking people away from their original context.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fweb-switch-content-08.DcB8F2ZV.webp&w=1536&h=720&f=png)
