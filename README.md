# ChatGPT Images connector for Claude

Lets Claude create and edit images with OpenAI's image models, the ones behind ChatGPT Images.
It is a small MCP server that runs as a Supabase Edge Function.

| Tool | What it does |
| --- | --- |
| `generate_image` | Makes an image from a description. Square, landscape or portrait, optional transparent background. |
| `edit_image` | Changes a saved image, or combines up to 4 images. |
| `list_images` | Lists saved images with fresh links. |

Claude shows a preview in the chat. The full-size PNG is saved in a private Supabase Storage bucket named
`chatgpt-images`, and Claude gives you a link to it that works for 7 days.

## You need

- An **OpenAI API key** from platform.openai.com, with credit on the account. A ChatGPT Plus or Pro subscription does
  not include API credit.
- A **Supabase project**.

## Set it up

1. **Deploy** from this folder:

   ```bash
   npx supabase functions deploy chatgpt-images --project-ref YOUR_PROJECT_REF
   ```

2. **Add two secrets** in Supabase, under Edge Functions > Secrets:

   | Name | Value |
   | --- | --- |
   | `OPENAI_API_KEY` | Your OpenAI key |
   | `CONNECTOR_KEY` | A random password you make up, 20 or more characters. It stops strangers from spending your credit. |

3. **Add it to Claude.** Go to claude.ai/customize/connectors > Add > Add custom connector.
   - URL: `https://YOUR_PROJECT_REF.supabase.co/functions/v1/chatgpt-images`
   - Sign-in: choose API key (or open Request headers) and send your `CONNECTOR_KEY` as `authorization` or `x-api-key`.

   For Claude Code:

   ```bash
   claude mcp add --transport http chatgpt-images https://YOUR_PROJECT_REF.supabase.co/functions/v1/chatgpt-images \
     --header "x-api-key: YOUR_CONNECTOR_KEY"
   ```

Then ask Claude: "Make an image of a red fox in the snow."

## Good to know

- **Cost.** OpenAI's estimate is about 2 to 5 US cents per image.
- **Your own photos.** Claude can't pass on a photo you attach to the chat. Give it a public link to the photo instead.
- **Time limit.** Requests stop after about two minutes, because Supabase ends them at 150.
- **Storage.** Images stay until you delete them in Supabase, under Storage > `chatgpt-images`.
- **Changing the key.** Update `CONNECTOR_KEY` in Supabase, then remove the connector in Claude and add it again.
