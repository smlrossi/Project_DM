import os
from dotenv import load_dotenv

# import namespaces
from openai import OpenAI
from azure.identity import DefaultAzureCredential, get_bearer_token_provider

instrucoes = (Path(__file__).parent / "agent-char-maker-inst.txt").read_text(encoding="utf-8")

def main():
    # Limpa o terminal
    os.system('cls' if os.name == 'nt' else 'clear')

    try:
        # Le a configuracao do arquivo .env (os VALORES ficam so no .env;
        # dentro do getenv vai apenas o NOME da variavel)
        load_dotenv()
        azure_openai_endpoint = os.getenv("AZURE_OPENAI_ENDPOINT")
        model_deployment = os.getenv("MODEL_DEPLOYMENT")

        # Initialize the OpenAI client
        # token_provider pega um token com o seu az login (sem chave de API)
        token_provider = get_bearer_token_provider(
            DefaultAzureCredential(), "https://ai.azure.com/.default"
        )
        openai_client = OpenAI(
            base_url=azure_openai_endpoint,
            api_key=token_provider
        )

        # Track responses (guarda o ID da ultima resposta; fica ACIMA do laco)
        last_response_id = None

        # Loop until the user wants to quit
        while True:
            input_text = input('\nSaudações aventureiro, no que eu posso te ajudar.(digite "quit" para sair): ')
            if input_text.lower() == "quit":
                break
            if len(input_text) == 0:
                print("Please enter a prompt.")
                continue

            # Get a response (streaming: a resposta chega aos poucos)
        params = {
            "model": model_deployment,
            "instructions": instrucoes,
            "input": input_text,
            "stream": True,
        }
        if last_response_id:  # só envia a partir da segunda mensa        gem
            params["previous_response_id"] = last_response_id

        stream = openai_client.responses.create(**params)

        for event in stream:
            if event.type == "response.output_textta":
                    print(event.delta, end="")
            elif event.type == "response.completed":
                    last_response_id = event.response.id
            print()

    except Exception as ex:
        print(ex)

if __name__ == '__main__':
    main()
