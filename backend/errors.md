## Prompt

http://localhost:3001/api/chat -F message="How many garment are in the wardrobe" 
{"error":"OpenRouter request failed: 400 {\"error\":{\"message\":\"Provider returned error\",\"code\":400,\"metadata\":{\"raw\":\"{\\\"message\\\":\\\"Validation: `messages[2].tool_calls[0].function.arguments` must be a valid JSON object string\\\",\\\"type\\\":\\\"Bad Request\\\",\\\"code\\\":400}\",\"provider_name\":\"CoreWeave\",\"is_byok\":false,\"previous_errors\":[{\"code\":400,\"message\":\"Upstream error from Groq: Failed to call a function. Please adjust your prompt. See 'failed_generation' for more details.\",\"provider_name\":\"Groq\"}]}},\"user_id\":\"user_3Im8Ngor2lQ8T6O2LNLAN69KrJw\"}"}

### BackendLogs