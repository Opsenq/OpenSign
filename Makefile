.PHONY: build run logs stop

# Copy .env.blink.example to .env.blink and fill it in first.
build:
	docker compose up -d --build --force-recreate

run:
	docker compose up -d

logs:
	docker compose logs -f

stop:
	docker compose down
