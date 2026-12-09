<!-- Source: https://fluent2.microsoft.design/components/web/react/core/toast/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Toast

A toast communicates the status of an action someone is trying to take or that something happened elsewhere in the app. Toasts are temporary surfaces. Use them for information that's useful and relevant, but not critical.

For critical messages, try a modal [Dialog](https://fluent2.microsoft.design/components/web/react/core/dialog/usage), [Field](https://fluent2.microsoft.design/components/web/react/core/field/usage) error, or [Message bar](https://fluent2.microsoft.design/components/web/react/core/messagebar/usage) instead.

Loading...

[Open in CodeSandbox](https://stackblitz.com/edit/7nxu7b?file=src%2Fexample.tsx)

## Resources

[

Toast storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-toast--docs)

* * *

## Types

Toasts generally fall into three categories: confirmation, progress, and communication. The toast component has slots that can be turned on and off to best help people achieve their goals. The ideal configuration and usage of each toast type is pictured below.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F5412ff2d77aef92a712a83615fc8eb85abcf9554.B1hA2pfp.png&w=728&h=520&f=png)

Confirmation toast

Confirmation toasts are shown to someone as a direct result of their action. A confirmation toast’s state can be success, error, warning, informational, or progress.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F6e69133ac0cd54021a0d1853b6313fb1c3e1d34a.CIun1GcJ.png&w=728&h=520&f=png)

Progress toast

Progress toasts inform someone about the status of an operation they initiated.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F554cfb0559a3e53eac022e7375a73bcfd1e6e42c.CuKXk7H3.png&w=1536&h=520&f=png)

Communication toast

Communication toasts inform someone of messages from the system or another person’s actions. These messages can include mentions, event reminders, replies, and system updates.

They include a call to action directly linking to a solution or the content that they reference. They can be either temporary or persistent. They’re dismissible only if there is another surface, like a notification center, where the customer can find this content again later.

* * *

## Behavior

### Dismissal

Toasts can have timed, conditional, or express dismissals, dependent on their use case.

#### Timed dismissal

If there is no action to take, toast will time out after seven seconds. Timed dismissal is best when there is no further action to take, like for a successful confirmation toast.

People who navigate via mouse can pause the timer by hovering over the toast. However, toasts that don’t include actions won’t receive keyboard focus for people who navigate primarily by keyboard.

#### Conditional dismissal

Use conditional dismissal for toasts that should persist until a condition is met, like a progress toast that dismisses once a task is complete.

Don’t use toasts for necessary actions. If you need the encourage people to take an action before moving forward, try a more forceful surface like a message bar or a dialog.

#### Express dismissal

Include the Close button to allow people to expressly dismiss toasts only if they can find that information again elsewhere, like in a notification center.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F1f70e75c603ff235c55d55793e3e8a54e4f068c6.CdRG5QpW.png&w=1536&h=520&f=png)

### Determinate and indeterminate progress

Progress toasts can be either determinate or indeterminate, depending on the needs of your app and the capabilities of the technology you’re building on.

When the completion time can be predicted, show a determinate progress bar and percentage of completion. Determinate progress bars offer a reliable user experience since they communicate status and assure people things are still working.

If the completion time is unknown or its accuracy is unreliable, show an indeterminate spinner icon instead. Don’t show both a spinner and a progress bar in the same toast.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fee8ad35c2708a36dfc919d2b33d90ae7726abb87.CEwqRanx.png&w=1536&h=520&f=png)

Don’t use both a spinner and a progress bar in a toast

* * *

## Layout

### Keep location predictable

Toasts should always appear in a consistent location within your app, where they are least likely to block the main content. This is usually the top-right or bottom-right.

Choose a location that works best for your product. For example, if you can toggle a notifications drawer from the top-right, place toasts there as well so that people will become used to looking for information in that part of the layout.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fc783d4a36db57e07333a74bf25f69ce8cbf54714.DXOvUm_a.png&w=728&h=440&f=png)

Place toasts in a consistent location

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fb28e4c4b937023ed3992a068c42dec6df683ed08.DHd96UDr.png&w=728&h=440&f=png)

Don’t block the main content

### Don’t overload the toaster

Toasts are wrapped in a container that handles their positioning, called a toaster.

New toasts always appear at the edge of a layout, pushing older toasts in the toaster toward the center. For example, if the toaster is at the top of the screen, a new toast will appear at the top and push any older toasts down.

Don’t show more than four toasts in a toaster and keep 16 pixels of space between them.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fd35acb67212d75fb9ad5e55f4e21fe5212ee2cff.380H4xql.png&w=3136&h=1680&f=png)

Stack up to 4 toasts

* * *

## Accessibility

Use the intent prop to properly determine the semantic styles, icons and `aria-live` regions and roles used in the toast.

All feedback states except info have an “assertive” aria-live and interrupt any other announcement a screen reader is making. Too many interruptions can disrupt someone’s flow, so don’t overload people with too many assertive toasts.

* * *

## Content

### Communicate the main message in the title

Keep toast titles brief and focus on the most important info; people might not read the rest. Most confirmation and communication toast titles use passive voice, which starts with a noun, and ends with a past tense verb. For example, “File saved” or “App was updated.”

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F9d04dc314edf4ce91e311b15afef39fc0dbc4ba7.BWX98QHX.png&w=728&h=520&f=png)

Confirmation toast title

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F5414b5b99ab061c98cd7fce403be1114c8f287dd.1Yb9PW2G.png&w=728&h=520&f=png)

Communication toast title

In progress toasts, start the title with an -ing verb that describes the process that’s happening and end with a noun. For example, “Uploading file” or “Migrating your data.” If there are multiple similar processes happening at once, combine them into one toast and summarize them in the title. For example, “Uploading 6 files to OneDrive.”

Only capitalize the first word of the title, and skip the period at the end. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) and [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F29b946e687119c62279bd5e802b65a02190dc6b0.BE_5i8iI.png&w=1536&h=520&f=png)

Progress toast title

### Give additional context in the body

Include additional information, like troubleshooting actions or next steps, in the optional body. Toasts are small surfaces and disappear quickly, so body content needs to be easy to skim at a glance. Try to limit body content to no more than 60 characters.

Note that if body content is pulled from an external source, like emails or mentions, it truncates after one line.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F16349d529e60ed2adb48f0f94e5b963b30fddcb4.BTAI56JI.png&w=1536&h=520&f=png)

### Use status text to describe progress

Give people the most accurate description of progress possible.

1.  For time-based estimates, use “X minutes remaining.” For example, “10 minutes remaining”
2.  For percentage-based estimates, use “X% complete.” For example, “65% complete”
3.  For estimates based on file size, use “X of X \[unit of measure\]”. For example, “10 of 17 GB”

Skip the period at the end of the status text. For more info, see [Periods](https://learn.microsoft.com/en-us/style-guide/punctuation/periods) in the Microsoft Writing Style Guide.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F8640244e09b5da988ee0eeb9b7d71effa9c39592.C5HOTqkP.png&w=1536&h=520&f=png)

### Buttons should respond to title text

Write button labels that are specific responses to the main message in the title. For example, the title “An app was shared with you” has the button text “Open app.”

Be concise—limit link text to one or two words and no more than 36 characters. Usually a single verb is best. Include a noun if there’s any ambiguity about what the verb is acting on. For example, “Open app” instead of “Open.”

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fed48766c8b71206535df625758e294ebeab5d270.D_nUxaqP.png&w=1536&h=520&f=png)
