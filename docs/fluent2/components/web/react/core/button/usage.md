<!-- Source: https://fluent2.microsoft.design/components/web/react/core/button/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Button Preview

A button triggers a single action or event.

Use buttons for important actions like submitting a response, committing a change, or moving to the next step. For navigating to another place, try a [link](https://fluent2.microsoft.design/components/web/react/core/link/usage) instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/s58vzz)

## Resources

[

Button storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-button-button--docs)

[

Button storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-button-button--docs)

[

Button pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/button/)

[

Button migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-button-migration--docs)

* * *

## Types

 ![Button](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton1.BOgDbfhL.webp&w=728&h=480&f=png)

Button

A standard button initiates a single action or event.

 ![Split Button](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton2.CuwphHJq.webp&w=728&h=480&f=png)

Split button

A split button lets someone take one of several related actions. The dominant action is the button label and additional actions are tucked away in a menu. The dominant action should not be repeated in the menu.

 ![Menu Button](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton3.B869cnFA.webp&w=728&h=480&f=png)

Menu button

A menu button toggles the display of a menu of options. Unlike the split button, the menu button does not surface a primary action.

 ![Compound Button](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton4.DmO3Os9p.webp&w=728&h=480&f=png)

Compound button

A compound button includes a main title and an additional description of the title. Use it when it’s helpful to include more detail.

* * *

## Behavior

 ![Toggle Button](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton5.BvTt_8u1.webp&w=1536&h=472&f=png)

Toggle button

A toggle button is a two-state behavior that switches a state between on and off. A button’s rest state indicates “off” while the selected state indicates “on.” The button and compound button types can have toggle behavior.

Toggle buttons are typically used in toolbars. In other scenarios like a settings panel, use a switch to let someone choose between two mutually exclusive options and trigger an immediate change.

To display toggle behavior, manipulate a button’s state properties. In the code, use the `ToggleButton` component and pass the `checked` prop.

* * *

## Layout

Only use one primary button in a layout for the most important action. If there are more than two buttons with equal priority, all buttons should have neutral backgrounds.

When there are many available minor actions, use the outline, subtle, or transparent appearances on all buttons to avoid a busy layout.

 ![Buton layout do](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton6.GuDqDYc9.webp&w=728&h=440&f=png)

Give primary buttons prominence

 ![Button layout don't](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton7.BJ2-aOBB.webp&w=728&h=440&f=png)

Don’t give secondary actions the same visual weight

Always give the primary button action prominent placement, either on top of or to the left of other actions. In right-to-left languages, primary button placement will be on the right.

* * *

## Accessibility

### Toggle button actions and states

Toggle buttons communicate two pieces of complementary information—the current status of a component and what happens when someone interacts with the component. When possible, use text as well as a change in visible indicator, like a change in icon or color, to convey both pieces of information.

 ![Button accessibility](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton8.CE3eRIlT.webp&w=1536&h=472&f=png)

Give context that communicates both state and action

### Color contrast on buttons

To ensure buttons are visually accessible, any button text must pass 4.5:1 and icons must pass 3:1 contrast against their background in all interactive states. As long as text and icons within buttons meet the contrast requirement, there’s no contrast requirement for the button stroke.

Disabled buttons aren’t interactive and don’t need to pass color contrast.

 ![Button accessibility contrast](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton9.BXjtufQl.webp&w=1536&h=472&f=png)

### Tooltips and ARIA labels

For disabled buttons, show a tooltip that states what is unavailable and why, and/or how to gain access to it.

For split buttons where part of the primary button label is not repeated in the secondary button options, include the skipped words in aria-describedby labels to make sure the meaning of each option is accessible to screen readers.

For example, in a split button that says **New message** as the primary button label, and just **Event** as the visible label for secondary option (without the word New), use New event as aria-describedby for that menu option.

* * *

## Content

In general, use active language that reflects the action that will happen next. Be brief, usually a single verb is best but include a noun if it increases clarity. Use sentence case and no end punctuation.

 ![Button content language](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbutton10.BggWY7Kc.webp&w=1536&h=472&f=png)

### Buttons that add or create

When someone can create something new, in most cases, use the button label “New”, followed by the name of the thing that they can create. For example, “New solution,” or “New mail.”

#### On a menu button

On a menu button where multiple options are available within a menu, use the button label “New”. Labels for the options in the menu should skip New, and just state the name of the new thing, like “Message,” or “Event.”

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_menunew.d-UNqHMD.webp&w=1536&h=472&f=png)

#### On a split button

On a split button, which displays a primary action in the rest state, use the full phrase in that primary action label, as well as in each of the other options. The primary action should not be repeated in the list of secondary options.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_splitnew.Z1XFHV63.webp&w=1536&h=840&f=png)

When adding or moving an existing item to a new place, use the button label Add followed by the type of existing item. For example, “Add agents” or “Add people.”

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_add.CQeyN7bT.webp&w=1536&h=472&f=png)

### Whenever possible, buttons respond to titles

In secondary surfaces with title slots, like [dialogs](https://fluent2.microsoft.design/components/web/react/core/dialog/usage) and [drawers](https://fluent2.microsoft.design/components/web/react/core/drawer/usage), write button labels that are specific responses to the main information in the title for the task. For example, the title “Delete this file?” should have buttons labeled “Delete” and “Cancel.”

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_buttonstitles.DcGntWKE.webp&w=1536&h=472&f=png)

### Moving through multistep flows

In multistep flows with dedicated surfaces, like wizards or carousels, use “Next” (not Continue) for the button that advances to the next step. To give the user the option to move backwards, use “Previous” (not Back).

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_prev_next.BNcY76cL.webp&w=1536&h=962&f=png)

### Buttons to end a task: Done, Finish, Close, Got it, and Dismiss

Use “Done” on the final screen of multi-step flows that only requires user acknowledgement. The Next button changes to Done on the last screen of the flow.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_Done.C_rbwi8D.webp&w=1536&h=840&f=png)

Use “Finish” when the options you select during the task are only committed by expressly selecting a button.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_finish.n_cBYmx-.webp&w=1536&h=840&f=png)

For an informational message that is not an error, and has no call to action, use “Close.”

In error messages, don’t use OK as a button label to dismiss the message. Use “Close” instead, which avoids implying that the error is acceptable.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_close.21pB5FMl.webp&w=1536&h=840&f=png)

Don’t confuse Close with Cancel.

-   Use “Cancel” to stop a task in progress, close the surface the task is running on, if applicable, and return to the previous state without saving changes.
-   Use “Close” when closing a dialog, drawer, or window, with no effect on the state of the task in progress. This is also the standard tooltip label for the “X” button. Don’t use the “X” button in combination with a Close button.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_closevcancel.DDUTIhpt.webp&w=1536&h=840&f=png)

Use “Got it” to indicate that it’s important to read the content before closing. These are usually helpful when telling uses about new apps or features and are used mostly in teaching popovers and FREs.

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_gotit.D8IVH4g8.webp&w=1536&h=840&f=png)

Use “Dismiss” when this button not ony closes the surface, but also prevents it from popping up again later with a reminder. To make this more explicit, it might be helpful to provide a checkbox for “Don’t show this again.”

 ![Button content patterns](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FContent_dismiss.C70HtTiO.webp&w=1536&h=840&f=png)

### Apply versus Save

In ideal experiences, changes users make save automatically so they don’t have to worry about losing data. If autosave functionality isn’t possible, give users the option to expressly save their changes. Use the button label Save to signal to users they can commit their changes. Make sure to include success or error signals to let users know whether their changes have been committed or not. [Message bars](https://fluent2.microsoft.design/components/web/react/core/messagebar/usage) and [confirmation toasts](https://fluent2.microsoft.design/components/web/react/core/toast/usage) work well in these scenarios.
