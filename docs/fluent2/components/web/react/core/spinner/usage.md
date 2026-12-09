<!-- Source: https://fluent2.microsoft.design/components/web/react/core/spinner/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Spinner Preview

Spinners visually communicate that something is processing. They’re used for loading states that take more than a second.

Spinners don’t show how much time is left before the process is done. To communicate a more specific status, try a determinate progress bar instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/uzfb83?file=/example.tsx)

## Resources

[

Spinner storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-spinner--docs)

[

Spinner storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-spinner--docs)

[

Spinner migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-spinner-migration--docs)

* * *

## Layout

Spinners should be centered over the section of the page that’s loading. If only one section is loading, the spinner shouldn’t block interaction with other sections on the page.

 ![Whole page spinner](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner1.Bt7Wy_Xw.webp&w=1536&h=840&f=png)

* * *

## Accessibility

If you know a process will take longer than three seconds, use a label with the spinner to let people know what’s happening in the background. The label text will be used in an **aria-labelledby** attribute and identified to screen readers.

* * *

## Content

Be as specific as possible about what’s happening. If possible, reflect the action word that triggered the spinner.

 ![Button loading](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner2.28whuoRj.webp&w=1536&h=472&f=png)

If no action has been taken yet, describe the background process in clear terms. For example, “Connecting to data …” instead of “Working on it …”

 ![Process description correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner3.BnI2vkV8.webp&w=728&h=440&f=png)

 ![Process description incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner4.De8rgj8D.webp&w=728&h=440&f=png)

If it’s not possible to be specific about what’s happening, avoid vague words, like “loading” or “authenticating.” Instead, use “Getting things ready …”

 ![Less specific correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner5.SZ6a3pmR.webp&w=728&h=440&f=png)

 ![Less specific incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fspinner6.Df-BirH1.webp&w=728&h=440&f=png)

Use short, -ing verbs for spinner labels. Keep it brief—three words or less—and end with an ellipsis to communicate the process is ongoing. Use a space before the ellipsis.

Use sentence style capitalization—only capitalize the first word. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide.
