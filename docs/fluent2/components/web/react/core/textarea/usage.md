<!-- Source: https://fluent2.microsoft.design/components/web/react/core/textarea/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Textarea Preview

A textarea allows people to enter long, free-form text data, like a comment.

If you only need someone to enter one line of information, try an [input](https://fluent2.microsoft.design/components/web/react/core/input/usage) instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/vvcdbo?file=/example.tsx)

## Resources

[

Textarea storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-textarea--docs)

[

Textarea storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-textarea--docs)

[

Textarea migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-textarea-migration--docs)

* * *

## Behavior

By default, textareas are not resizable. If there is overflow content, the textarea will scroll. Optionally, you can change the value of the `resize` prop to let people control how large the textarea is and how much information they see at once.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FReact-textarea-behavior1.D7fFDXdd.webp&w=1536&h=840&f=png)

* * *

## Layout

The size of the textarea should fit the approximate volume of the content you expect people to enter.

* * *

## Accessibility

Don’t use placeholder text in the textarea for essential information that people will need to complete the textarea. If you do include placeholder text, be sure it is combined with a label. When someone focuses on the input, the placeholder disappears, and removing the prompt can make it difficult for some people, including those with cognitive impairments, to enter information.

Placeholder text must be associated with an `aria-label` for assistive technologies.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ftextarea1.CB4mxYgx.webp&w=728&h=440&f=png)

Include a label and use the placeholder to reinforce it

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ftextarea2.BD_pY6ij.webp&w=728&h=440&f=png)

Don’t put too much information in the placeholder

* * *

## Content

### Placeholder text

You can use placeholder text to give a short, supplementary hint, or an example of formatting for the expected input value. It should guide people toward how to provide data if it’s not intuitive from the label. For example, “Type a new message” as placeholder text in a chat box.

Skip the period in placeholder text. For more info, see [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ftextarea3.B8gpA_-f.webp&w=1536&h=840&f=png)

Don’t use placeholder text for essential information, which should appear either in the label or in helper text below the textarea, so it’s always visible. If you do include placeholder text, be sure it is combined with a label. See the [field](https://fluent2.microsoft.design/components/web/react/core/field/usage) component for more info.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FReact-textarea-content2.C6EcOK64.webp&w=1536&h=840&f=png)
